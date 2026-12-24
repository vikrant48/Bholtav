import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  auditLogs,
  count,
  type Database,
  desc,
  eq,
  gte,
  inArray,
  type Listing,
  listingMedia,
  listings,
  media,
  type Media,
  type ModerationCaseRow,
  moderationCases,
  type NewReportRow,
  profiles,
  type ReportRow,
  reports,
  type ReviewRow,
  reviews,
  sellerPayoutAccounts,
  sql,
  type SQL,
  type Tx,
  users,
  type UserTrustRow,
  userTrust,
} from '@bholtav/db';
import type { AccountStatus, UserRole } from '@bholtav/shared-types';
import type {
  ModerationCaseKind,
  ModerationCaseStatus,
  ModerationReason,
  ModerationResolution,
  ReportStatus,
} from '@bholtav/validation';
import type { RequestMeta } from '../auth/auth.types.js';
import { exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { DATABASE } from '../database/database.module.js';
import { MAX_CASE_REPORTS, UPHELD_REPORTS_WINDOW_DAYS } from './moderation.constants.js';

type Executor = Database['primary'] | Tx;

/** The target of a moderation case: a listing (listing cases) or a user (user report cases). */
export type CaseTarget =
  | { readonly kind: 'listing_review' | 'listing_reports'; readonly listingId: string }
  | { readonly kind: 'user_reports'; readonly userId: string };

/** A case of the queue with its count of open reports. */
export interface CaseSummaryRecord {
  readonly row: ModerationCaseRow;
  readonly openReports: number;
  readonly openedAtExact: string;
}

/** A user as moderators see them (never a phone number or email address). */
export interface ModeratorUserRecord {
  readonly id: string;
  readonly status: AccountStatus;
  readonly role: UserRole;
  readonly createdAt: Date;
  readonly displayName: string | null;
  readonly avatar: Media | null;
  readonly phoneVerified: boolean;
  readonly idVerified: boolean;
  readonly trust: UserTrustRow | null;
}

/** One entry of the moderation audit log. */
export interface ModerationAuditEntry {
  readonly actorUserId: string;
  /** Dotted lowercase action, e.g. `moderation.case_resolved`. */
  readonly action: string;
  readonly entityType: 'moderation_case' | 'listing' | 'user' | 'review' | 'report';
  readonly entityId: string;
  readonly meta: RequestMeta;
  readonly metadata: Record<string, unknown>;
}

/** The listing columns a moderation change writes. */
export type ListingModerationChange = Partial<
  Pick<Listing, 'status' | 'rejectionReason' | 'publishedAt' | 'expiresAt'>
>;

/**
 * Reports, moderation cases and the listing / user / review rows moderators act on (Step 19).
 *
 * Lock order (as the offers service): listing → case → reports. Cases are created with
 * `INSERT … ON CONFLICT DO NOTHING` on their partial unique indexes (one OPEN case per kind and
 * target), so concurrent reports join the same case.
 */
@Injectable()
export class ModerationCasesRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The database clock (rules are checked against it). */
  async clock(tx: Tx): Promise<Date> {
    const result = await tx.execute<{ now: Date | string }>(sql`SELECT clock_timestamp() AS now`);
    const value = result.rows[0]?.now;
    if (value === undefined) throw new Error('clock_timestamp() returned no row');
    return value instanceof Date ? value : new Date(value);
  }

  // ---- Listings and users ----------------------------------------------------------------------

  async lockListing(tx: Tx, listingId: string): Promise<Listing | undefined> {
    const [row] = await tx.select().from(listings).where(eq(listings.id, listingId)).for('update');
    return row;
  }

  async updateListing(
    tx: Tx,
    listingId: string,
    change: ListingModerationChange,
  ): Promise<Listing> {
    const [row] = await tx
      .update(listings)
      .set({ ...change, updatedAt: sql`now()` })
      .where(eq(listings.id, listingId))
      .returning();
    if (row === undefined) throw new Error(`listing ${listingId} vanished`);
    return row;
  }

  /** The listing's active reservation exists (reserved listings are never hidden mid-deal). */
  async hasActiveReservation(tx: Tx, listingId: string): Promise<boolean> {
    const result = await tx.execute<{ id: string }>(
      sql`SELECT id FROM reservations WHERE listing_id = ${listingId} AND status = 'active' LIMIT 1`,
    );
    return result.rows.length > 0;
  }

  async userStatus(executor: Executor, userId: string): Promise<AccountStatus | undefined> {
    const [row] = await executor
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    return row?.status;
  }

  async lockUser(
    tx: Tx,
    userId: string,
  ): Promise<{ status: AccountStatus; role: UserRole } | undefined> {
    const [row] = await tx
      .select({ status: users.status, role: users.role })
      .from(users)
      .where(eq(users.id, userId))
      .for('no key update');
    return row;
  }

  async suspendUser(
    tx: Tx,
    userId: string,
    reason: string,
    at: Date,
    until: Date | null,
  ): Promise<void> {
    await tx
      .update(users)
      .set({
        status: 'suspended',
        suspendedAt: at,
        suspendedUntil: until,
        suspensionReason: reason,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
  }

  /** A new end or reason of a running suspension (Step 20). */
  async updateSuspension(
    tx: Tx,
    userId: string,
    reason: string,
    until: Date | null,
  ): Promise<void> {
    await tx
      .update(users)
      .set({ suspendedUntil: until, suspensionReason: reason, updatedAt: sql`now()` })
      .where(eq(users.id, userId));
  }

  async unsuspendUser(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(users)
      .set({
        status: 'active',
        suspendedAt: null,
        suspendedUntil: null,
        suspensionReason: null,
        updatedAt: sql`now()`,
      })
      .where(eq(users.id, userId));
  }

  async moderatorUsers(userIds: readonly string[]): Promise<Map<string, ModeratorUserRecord>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.database.primary
      .select({
        id: users.id,
        status: users.status,
        role: users.role,
        createdAt: users.createdAt,
        displayName: profiles.displayName,
        avatar: media,
        phoneVerified: sql<boolean>`${users.phoneVerifiedAt} IS NOT NULL`,
        idVerified: sql<boolean>`COALESCE(${sellerPayoutAccounts.status} = 'activated', false)`,
        trust: userTrust,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .leftJoin(userTrust, eq(userTrust.userId, users.id))
      .leftJoin(sellerPayoutAccounts, eq(sellerPayoutAccounts.userId, users.id))
      .where(inArray(users.id, [...new Set(userIds)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Upheld reports against each user in the last UPHELD_REPORTS_WINDOW_DAYS days. */
  async upheldReportCounts(userIds: readonly string[]): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.database.primary
      .select({ userId: reports.reportedUserId, value: count() })
      .from(reports)
      .where(
        and(
          inArray(reports.reportedUserId, [...new Set(userIds)]),
          eq(reports.status, 'upheld'),
          gte(
            reports.resolvedAt,
            sql`now() - make_interval(days => ${UPHELD_REPORTS_WINDOW_DAYS})`,
          ),
        ),
      )
      .groupBy(reports.reportedUserId);
    return new Map(rows.map((row) => [row.userId, row.value]));
  }

  /** A listing's photos in display order (moderators see their image check results). */
  async listingPhotos(listingId: string): Promise<Media[]> {
    const rows = await this.database.primary
      .select({ media })
      .from(listingMedia)
      .innerJoin(media, eq(media.id, listingMedia.mediaId))
      .where(and(eq(listingMedia.listingId, listingId), eq(media.purpose, 'listing_photo')))
      .orderBy(asc(listingMedia.position));
    return rows.map((row) => row.media);
  }

  async findListing(listingId: string): Promise<Listing | undefined> {
    const [row] = await this.database.primary
      .select()
      .from(listings)
      .where(eq(listings.id, listingId));
    return row;
  }

  // ---- Reviews ---------------------------------------------------------------------------------

  async lockReview(tx: Tx, reviewId: string): Promise<ReviewRow | undefined> {
    const [row] = await tx.select().from(reviews).where(eq(reviews.id, reviewId)).for('update');
    return row;
  }

  async hideReview(tx: Tx, reviewId: string, reason: string, at: Date): Promise<void> {
    await tx
      .update(reviews)
      .set({ hiddenAt: at, hiddenReason: reason })
      .where(eq(reviews.id, reviewId));
  }

  // ---- Cases -----------------------------------------------------------------------------------

  /**
   * The open case of the target, created when there is none. `created` tells whether this call
   * opened it.
   */
  async openCase(
    tx: Tx,
    target: CaseTarget,
    reason: ModerationReason,
  ): Promise<{ row: ModerationCaseRow; created: boolean }> {
    const values =
      target.kind === 'user_reports'
        ? { kind: target.kind, userId: target.userId }
        : { kind: target.kind, listingId: target.listingId };
    const [inserted] = await tx
      .insert(moderationCases)
      .values({ ...values, reasons: [reason] })
      .onConflictDoNothing()
      .returning();
    if (inserted !== undefined) return { row: inserted, created: true };
    const existing = await this.lockOpenCase(tx, target);
    if (existing === undefined) throw new Error('open moderation case vanished');
    return { row: await this.addReason(tx, existing, reason), created: false };
  }

  async lockOpenCase(tx: Tx, target: CaseTarget): Promise<ModerationCaseRow | undefined> {
    const [row] = await tx
      .select()
      .from(moderationCases)
      .where(
        and(
          eq(moderationCases.kind, target.kind),
          eq(moderationCases.status, 'open'),
          target.kind === 'user_reports'
            ? eq(moderationCases.userId, target.userId)
            : eq(moderationCases.listingId, target.listingId),
        ),
      )
      .for('update');
    return row;
  }

  /** Adds a reason code to the case unless one with the same code (and detail) is there. */
  async addReason(
    tx: Tx,
    row: ModerationCaseRow,
    reason: ModerationReason,
  ): Promise<ModerationCaseRow> {
    const present = row.reasons.some(
      (existing) => existing.code === reason.code && existing.detail === reason.detail,
    );
    if (present) return row;
    const [updated] = await tx
      .update(moderationCases)
      .set({ reasons: [...row.reasons, reason] })
      .where(eq(moderationCases.id, row.id))
      .returning();
    if (updated === undefined) throw new Error('moderation case vanished');
    return updated;
  }

  async findCase(executor: Executor, caseId: string): Promise<ModerationCaseRow | undefined> {
    const [row] = await executor
      .select()
      .from(moderationCases)
      .where(eq(moderationCases.id, caseId));
    return row;
  }

  async lockCase(tx: Tx, caseId: string): Promise<ModerationCaseRow | undefined> {
    const [row] = await tx
      .select()
      .from(moderationCases)
      .where(eq(moderationCases.id, caseId))
      .for('update');
    return row;
  }

  async resolveCase(
    tx: Tx,
    caseId: string,
    values: {
      readonly resolution: ModerationResolution;
      readonly resolvedBy: string | null;
      readonly note: string | null;
      readonly at: Date;
    },
  ): Promise<ModerationCaseRow> {
    const [row] = await tx
      .update(moderationCases)
      .set({
        status: 'resolved',
        resolution: values.resolution,
        resolvedBy: values.resolvedBy,
        resolvedAt: values.at,
        note: values.note,
      })
      .where(eq(moderationCases.id, caseId))
      .returning();
    if (row === undefined) throw new Error('moderation case vanished');
    return row;
  }

  /**
   * One page of the queue: open cases oldest first, resolved cases newest first (keyset on
   * opened_at, id; index `moderation_cases_status_opened_at_idx`).
   */
  async pageCases(
    status: ModerationCaseStatus,
    kind: ModerationCaseKind | undefined,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<CaseSummaryRecord[]> {
    const ascending = status === 'open';
    const conditions: SQL[] = [eq(moderationCases.status, status)];
    if (kind !== undefined) conditions.push(eq(moderationCases.kind, kind));
    if (after !== null) {
      conditions.push(
        ascending
          ? sql`(${moderationCases.openedAt}, ${moderationCases.id}) > (${after.t}::timestamptz, ${after.id}::uuid)`
          : sql`(${moderationCases.openedAt}, ${moderationCases.id}) < (${after.t}::timestamptz, ${after.id}::uuid)`,
      );
    }
    const order = ascending
      ? [asc(moderationCases.openedAt), asc(moderationCases.id)]
      : [desc(moderationCases.openedAt), desc(moderationCases.id)];
    return this.database.primary
      .select({
        row: moderationCases,
        openReports: sql<number>`(
          SELECT count(*)::int FROM ${reports}
          WHERE ${reports.caseId} = ${moderationCases.id} AND ${reports.status} = 'open'
        )`,
        openedAtExact: exactTimestamp(moderationCases.openedAt),
      })
      .from(moderationCases)
      .where(and(...conditions))
      .orderBy(...order)
      .limit(limit);
  }

  async openReportCount(executor: Executor, caseId: string): Promise<number> {
    const [row] = await executor
      .select({ value: count() })
      .from(reports)
      .where(and(eq(reports.caseId, caseId), eq(reports.status, 'open')));
    return row?.value ?? 0;
  }

  // ---- Reports ---------------------------------------------------------------------------------

  async hasOpenReport(
    tx: Tx,
    reporterId: string,
    target: { readonly listingId: string } | { readonly userId: string },
  ): Promise<boolean> {
    const condition =
      'listingId' in target
        ? and(eq(reports.targetType, 'listing'), eq(reports.listingId, target.listingId))
        : and(eq(reports.targetType, 'user'), eq(reports.reportedUserId, target.userId));
    const [row] = await tx
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.reporterId, reporterId), eq(reports.status, 'open'), condition))
      .limit(1);
    return row !== undefined;
  }

  async insertReport(tx: Tx, values: NewReportRow): Promise<ReportRow> {
    const [row] = await tx.insert(reports).values(values).returning();
    if (row === undefined) throw new Error('report insert returned no row');
    return row;
  }

  /** Distinct accounts with open reports on the listing (auto-hide threshold). */
  async distinctOpenReporters(tx: Tx, listingId: string): Promise<number> {
    const [row] = await tx
      .select({ value: sql<number>`count(DISTINCT ${reports.reporterId})::int` })
      .from(reports)
      .where(
        and(
          eq(reports.targetType, 'listing'),
          eq(reports.listingId, listingId),
          eq(reports.status, 'open'),
        ),
      );
    return row?.value ?? 0;
  }

  async reportsOfCase(caseId: string): Promise<ReportRow[]> {
    return this.database.primary
      .select()
      .from(reports)
      .where(eq(reports.caseId, caseId))
      .orderBy(desc(reports.createdAt))
      .limit(MAX_CASE_REPORTS);
  }

  /** Resolves the case's open reports; returns the reported users. */
  async resolveReportsOfCase(
    tx: Tx,
    caseId: string,
    status: Exclude<ReportStatus, 'open'>,
    at: Date,
  ): Promise<string[]> {
    const rows = await tx
      .update(reports)
      .set({ status, resolvedAt: at })
      .where(and(eq(reports.caseId, caseId), eq(reports.status, 'open')))
      .returning({ reportedUserId: reports.reportedUserId });
    return [...new Set(rows.map((row) => row.reportedUserId))];
  }

  // ---- Audit -----------------------------------------------------------------------------------

  async audit(tx: Tx, entry: ModerationAuditEntry): Promise<void> {
    await tx.insert(auditLogs).values({
      actorType: 'admin',
      actorUserId: entry.actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ip: entry.meta.ip,
      userAgent: entry.meta.userAgent,
      requestId: entry.meta.requestId,
      metadata: entry.metadata,
      createdAt: sql`now()`,
    });
  }
}
