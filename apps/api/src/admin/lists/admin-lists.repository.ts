import { Inject, Injectable } from '@nestjs/common';
import { and, type AuditLog, auditLogs, type Database, desc, eq, sql, type SQL } from '@bholtav/db';
import type {
  AdminAuditLogsQuery,
  AdminPayoutAccountsQuery,
  AdminReportsQuery,
} from '@bholtav/validation';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../../common/keyset.js';
import { DATABASE } from '../../database/database.module.js';

/** Position of a raw row in a (time DESC, id DESC) list. */
interface Keyed extends Record<string, unknown> {
  readonly exact: string;
}

export interface ReportListRow extends Keyed {
  readonly id: string;
  readonly status: string;
  readonly reason: string;
  readonly description: string | null;
  readonly target_type: string;
  readonly reporter_id: string;
  readonly reporter_name: string | null;
  readonly reported_user_id: string;
  readonly reported_name: string | null;
  readonly listing_id: string | null;
  readonly listing_title: string | null;
  readonly listing_status: string | null;
  readonly case_id: string | null;
  readonly created_at: Date | string;
  readonly resolved_at: Date | string | null;
}

export interface PayoutAccountRow extends Keyed {
  readonly user_id: string;
  readonly display_name: string | null;
  readonly status: string;
  readonly legal_name: string;
  readonly pan_last4: string;
  readonly bank_account_last4: string;
  readonly ifsc: string;
  readonly secure_pay_enabled: boolean;
  readonly razorpay_account_id: string | null;
  readonly requirements: unknown;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
}

export interface EscrowRow extends Keyed {
  readonly id: string;
  readonly status: 'paid' | 'disputed';
  readonly listing_id: string;
  readonly listing_title: string | null;
  readonly buyer_id: string;
  readonly seller_id: string;
  readonly price_paise: string | number;
  readonly total_paise: string | number;
  readonly paid_at: Date | string;
  readonly handed_over_at: Date | string | null;
  readonly handover_deadline_at: Date | string | null;
  readonly release_at: Date | string | null;
}

export interface PaymentFailureRow extends Keyed {
  readonly id: string;
  readonly kind: 'transfer_failed' | 'refund_failed';
  readonly order_id: string | null;
  readonly user_id: string | null;
  readonly amount_paise: string | number | null;
  readonly status: string | null;
  readonly error_code: string | null;
  readonly created_at: Date | string;
}

function keysetSql(time: string, id: string, after: TimeKeyset | null): SQL {
  return after === null
    ? sql`TRUE`
    : sql`(${sql.raw(time)}, ${sql.raw(id)}) < (${after.t}::timestamptz, ${after.id}::uuid)`;
}

/**
 * The read-only lists of the admin panel (Step 20): reports, payout accounts (masked), orders in
 * escrow, failed releases / refunds, and the audit log. Keyset pages on (time DESC, id DESC),
 * read from the replica.
 */
@Injectable()
export class AdminListsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async reports(
    query: AdminReportsQuery,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<ReportListRow[]> {
    const status = query.status === undefined ? sql`TRUE` : sql`r.status = ${query.status}`;
    const target =
      query.targetType === undefined ? sql`TRUE` : sql`r.target_type = ${query.targetType}`;
    const result = await this.database.replica.execute<ReportListRow>(sql`
      SELECT r.id, r.status, r.reason, r.description, r.target_type,
             r.reporter_id, rp.display_name AS reporter_name,
             r.reported_user_id, up.display_name AS reported_name,
             r.listing_id, l.title AS listing_title, l.status AS listing_status,
             r.case_id, r.created_at, r.resolved_at,
             ${exactTimestamp(sql.raw('r.created_at'))} AS exact
      FROM reports r
      LEFT JOIN profiles rp ON rp.user_id = r.reporter_id
      LEFT JOIN profiles up ON up.user_id = r.reported_user_id
      LEFT JOIN listings l ON l.id = r.listing_id
      WHERE ${status} AND ${target} AND ${keysetSql('r.created_at', 'r.id', after)}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  }

  async payoutAccounts(
    query: AdminPayoutAccountsQuery,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<PayoutAccountRow[]> {
    const status = query.status === undefined ? sql`TRUE` : sql`a.status = ${query.status}`;
    const result = await this.database.replica.execute<PayoutAccountRow>(sql`
      SELECT a.user_id, p.display_name, a.status, a.legal_name, a.pan_last4,
             a.bank_account_last4, a.ifsc, a.secure_pay_enabled, a.razorpay_account_id,
             a.requirements, a.created_at, a.updated_at,
             ${exactTimestamp(sql.raw('a.created_at'))} AS exact
      FROM seller_payout_accounts a
      LEFT JOIN profiles p ON p.user_id = a.user_id
      WHERE ${status} AND ${keysetSql('a.created_at', 'a.user_id', after)}
      ORDER BY a.created_at DESC, a.user_id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  }

  /** Secure Pay orders whose money is held (paid or disputed, not released or refunded). */
  async escrow(after: TimeKeyset | null, limit: number): Promise<EscrowRow[]> {
    const result = await this.database.replica.execute<EscrowRow>(sql`
      SELECT o.id, o.status, o.listing_id, l.title AS listing_title, o.buyer_id, o.seller_id,
             o.price_paise, o.total_paise, o.paid_at, o.handed_over_at,
             o.handover_deadline_at, o.release_at,
             ${exactTimestamp(sql.raw('o.paid_at'))} AS exact
      FROM orders o
      JOIN listings l ON l.id = o.listing_id
      WHERE o.method = 'secure_pay' AND o.status IN ('paid', 'disputed')
        AND o.paid_at IS NOT NULL AND o.released_at IS NULL
        AND ${keysetSql('o.paid_at', 'o.id', after)}
      ORDER BY o.paid_at DESC, o.id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  }

  async paymentFailures(after: TimeKeyset | null, limit: number): Promise<PaymentFailureRow[]> {
    const result = await this.database.replica.execute<PaymentFailureRow>(sql`
      SELECT e.id, e.kind, e.order_id, e.user_id, e.amount_paise, e.status, e.error_code,
             e.created_at, ${exactTimestamp(sql.raw('e.created_at'))} AS exact
      FROM payment_events e
      WHERE e.kind IN ('transfer_failed', 'refund_failed')
        AND ${keysetSql('e.created_at', 'e.id', after)}
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT ${limit}
    `);
    return result.rows;
  }

  async auditLogs(
    query: AdminAuditLogsQuery,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<(AuditLog & { exact: string })[]> {
    const conditions: SQL[] = [];
    if (query.actorUserId !== undefined) {
      conditions.push(eq(auditLogs.actorUserId, query.actorUserId));
    }
    if (query.action !== undefined) conditions.push(eq(auditLogs.action, query.action));
    if (query.entityType !== undefined) conditions.push(eq(auditLogs.entityType, query.entityType));
    if (query.entityId !== undefined) conditions.push(eq(auditLogs.entityId, query.entityId));
    if (after !== null) conditions.push(afterKeyset(auditLogs.createdAt, auditLogs.id, after));
    const rows = await this.database.replica
      .select({ row: auditLogs, exact: exactTimestamp(auditLogs.createdAt) })
      .from(auditLogs)
      .where(conditions.length === 0 ? undefined : and(...conditions))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit);
    return rows.map(({ row, exact }) => ({ ...row, exact }));
  }
}
