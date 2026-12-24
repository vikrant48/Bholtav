import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Database, sql } from '@bholtav/db';
import {
  ADMIN_STATS_RANGE_DAYS,
  type AdminStats,
  adminStatsSchema,
  type AdminStatsRange,
} from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { DATABASE } from '../../database/database.module.js';
import { REDIS } from '../../redis/redis.module.js';
import { ADMIN_STATS_CACHE_TTL_SECONDS } from '../admin.constants.js';

const DAY_MS = 86_400_000;
const cacheKey = (range: AdminStatsRange) => `admin-stats:v1:${range}`;

interface TotalsRow extends Record<string, unknown> {
  users_total: number;
  users_new: number;
  listings_published: number;
  listings_active: number;
  listings_pending: number;
  orders_created: number;
  orders_secure_pay: number;
  orders_completed: number;
  gmv_paise: string | number;
  negotiations_started: number;
  negotiations_accepted: number;
  open_cases: number;
  open_reports: number;
  open_tickets: number;
  median_hours: number | null;
}

interface DayRow extends Record<string, unknown> {
  day: string;
  new_users: number;
  listings_published: number;
  orders_created: number;
  orders_completed: number;
  gmv_paise: string | number;
  negotiations_started: number;
  negotiations_accepted: number;
}

/** The first moment of the range: UTC midnight, `days - 1` days before today. */
export function rangeStart(now: Date, days: number): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/**
 * The dashboard numbers (moderators and admins, Step 20): totals for the range, current counts
 * (active listings, the moderation work waiting) and a daily series (UTC days). GMV = item prices
 * of the orders completed. "Accepted" negotiations = those started in the range that reached a
 * deal. Cached in Redis for ADMIN_STATS_CACHE_TTL_SECONDS (5 min), read from the replica; the
 * open counts in the navigation come from here too, so they lag by at most that long.
 */
@Injectable()
export class AdminStatsService {
  private readonly logger = new Logger(AdminStatsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async overview(range: AdminStatsRange): Promise<AdminStats> {
    try {
      const raw = await this.redis.get(cacheKey(range));
      if (raw !== null) {
        const parsed = adminStatsSchema.safeParse(JSON.parse(raw));
        if (parsed.success) return parsed.data;
      }
    } catch (error) {
      this.logger.warn(`Stats cache read failed: ${(error as Error).message}`);
    }
    const stats = await this.compute(range, new Date());
    try {
      await this.redis.set(
        cacheKey(range),
        JSON.stringify(stats),
        'EX',
        ADMIN_STATS_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Stats cache write failed: ${(error as Error).message}`);
    }
    return stats;
  }

  private async compute(range: AdminStatsRange, now: Date): Promise<AdminStats> {
    const days = ADMIN_STATS_RANGE_DAYS[range];
    const from = rangeStart(now, days);
    const db = this.database.replica;
    const totals = (
      await db.execute<TotalsRow>(sql`
        SELECT
          (SELECT count(*)::int FROM users WHERE status <> 'deleted') AS users_total,
          (SELECT count(*)::int FROM users WHERE created_at >= ${from}) AS users_new,
          (SELECT count(*)::int FROM listings WHERE published_at >= ${from}) AS listings_published,
          (SELECT count(*)::int FROM listings WHERE status = 'active') AS listings_active,
          (SELECT count(*)::int FROM listings WHERE status = 'pending_review') AS listings_pending,
          (SELECT count(*)::int FROM orders WHERE created_at >= ${from}) AS orders_created,
          (SELECT count(*)::int FROM orders
            WHERE created_at >= ${from} AND method = 'secure_pay') AS orders_secure_pay,
          (SELECT count(*)::int FROM orders
            WHERE status = 'completed' AND completed_at >= ${from}) AS orders_completed,
          (SELECT COALESCE(sum(price_paise), 0) FROM orders
            WHERE status = 'completed' AND completed_at >= ${from}) AS gmv_paise,
          (SELECT count(*)::int FROM negotiations WHERE created_at >= ${from}) AS negotiations_started,
          (SELECT count(*)::int FROM negotiations
            WHERE created_at >= ${from} AND agreed_price_paise IS NOT NULL) AS negotiations_accepted,
          (SELECT count(*)::int FROM moderation_cases WHERE status = 'open') AS open_cases,
          (SELECT count(*)::int FROM reports WHERE status = 'open') AS open_reports,
          (SELECT count(*)::int FROM support_tickets
            WHERE status IN ('open', 'in_review')) AS open_tickets,
          (SELECT percentile_cont(0.5) WITHIN GROUP (
              ORDER BY extract(epoch FROM resolved_at - opened_at) / 3600)
            FROM moderation_cases
            WHERE status = 'resolved' AND resolved_at >= ${from}) AS median_hours
      `)
    ).rows[0];
    const series = (
      await db.execute<DayRow>(sql`
        WITH day AS (
          SELECT generate_series(${from}::timestamptz, ${now}::timestamptz, interval '1 day') AS start
        )
        SELECT to_char(day.start AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
          (SELECT count(*)::int FROM users
            WHERE created_at >= day.start AND created_at < day.start + interval '1 day') AS new_users,
          (SELECT count(*)::int FROM listings
            WHERE published_at >= day.start AND published_at < day.start + interval '1 day')
            AS listings_published,
          (SELECT count(*)::int FROM orders
            WHERE created_at >= day.start AND created_at < day.start + interval '1 day')
            AS orders_created,
          (SELECT count(*)::int FROM orders WHERE status = 'completed'
            AND completed_at >= day.start AND completed_at < day.start + interval '1 day')
            AS orders_completed,
          (SELECT COALESCE(sum(price_paise), 0) FROM orders WHERE status = 'completed'
            AND completed_at >= day.start AND completed_at < day.start + interval '1 day')
            AS gmv_paise,
          (SELECT count(*)::int FROM negotiations
            WHERE created_at >= day.start AND created_at < day.start + interval '1 day')
            AS negotiations_started,
          (SELECT count(*)::int FROM negotiations WHERE agreed_price_paise IS NOT NULL
            AND created_at >= day.start AND created_at < day.start + interval '1 day')
            AS negotiations_accepted
        FROM day
        ORDER BY day.start
      `)
    ).rows;

    const created = totals?.orders_created ?? 0;
    return {
      range,
      from: from.toISOString(),
      to: now.toISOString(),
      generatedAt: now.toISOString(),
      users: { total: totals?.users_total ?? 0, new: totals?.users_new ?? 0 },
      listings: {
        published: totals?.listings_published ?? 0,
        active: totals?.listings_active ?? 0,
        pendingReview: totals?.listings_pending ?? 0,
      },
      orders: {
        created,
        completed: totals?.orders_completed ?? 0,
        gmvPaise: Number(totals?.gmv_paise ?? 0),
        securePayShareBps:
          created === 0 ? 0 : Math.round(((totals?.orders_secure_pay ?? 0) * 10_000) / created),
      },
      negotiations: {
        started: totals?.negotiations_started ?? 0,
        accepted: totals?.negotiations_accepted ?? 0,
      },
      moderation: {
        openCases: totals?.open_cases ?? 0,
        openReports: totals?.open_reports ?? 0,
        openTickets: totals?.open_tickets ?? 0,
        medianHoursToResolve:
          totals?.median_hours === null || totals?.median_hours === undefined
            ? null
            : Math.round(totals.median_hours * 10) / 10,
      },
      daily: series.map((row) => ({
        date: row.day,
        newUsers: row.new_users,
        listingsPublished: row.listings_published,
        ordersCreated: row.orders_created,
        ordersCompleted: row.orders_completed,
        gmvPaise: Number(row.gmv_paise),
        negotiationsStarted: row.negotiations_started,
        negotiationsAccepted: row.negotiations_accepted,
      })),
    };
  }
}
