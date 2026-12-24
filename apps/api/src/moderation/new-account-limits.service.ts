import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  and,
  conversations,
  count,
  eq,
  gte,
  inArray,
  listings,
  ne,
  negotiations,
  type SQL,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import {
  type ApiErrorResponse,
  isNewAccount,
  type ModerationErrorCode,
  type NewAccountActivity,
  newAccountLimitCheck,
  type NewAccountLimitKind,
} from '@bholtav/validation';
import { ModerationSettingsService } from './moderation-settings.service.js';

const DAY_MS = 24 * 3600_000;

/** Statuses that count as a seller's live listings for the new-account limit. */
const LIVE_STATUSES = ['pending_review', 'active', 'reserved'] as const;

/**
 * 409 with the moderation code and when to try again (`retryAt`), e.g.
 * `moderation.new_account_listing_limit`. Clients translate the code with the time.
 */
export class NewAccountLimitException extends HttpException {
  constructor(code: ModerationErrorCode, retryAt: Date) {
    const body: ApiErrorResponse = {
      statusCode: HttpStatus.CONFLICT,
      error: 'Conflict',
      message: code,
      retryAt: retryAt.toISOString(),
    };
    super(body, HttpStatus.CONFLICT);
  }
}

interface WindowCount {
  readonly value: number;
  readonly oldest: Date | string | null;
}

const toDate = (value: Date | string | null): Date | null =>
  value === null ? null : value instanceof Date ? value : new Date(value);

/**
 * Limits for new accounts (Step 19, user decision 3): accounts younger than `new_account_days`
 * may publish at most `new_account_max_listings_per_day` listings per rolling 24 h and keep at most
 * `new_account_max_active_listings` live, and start at most `new_account_max_conversations_per_day`
 * chats and `new_account_max_negotiations_per_day` offer negotiations per 24 h. Older accounts are
 * never limited here. The rule itself is `newAccountLimitCheck` (@bholtav/validation).
 *
 * Called inside the write's transaction, after the caller's row is locked, so the counts include
 * everything committed before.
 */
@Injectable()
export class NewAccountLimitsService {
  constructor(private readonly settings: ModerationSettingsService) {}

  /**
   * Throws NewAccountLimitException when the caller is a new account over the limit of `kind`.
   * `excludeListingId`: the listing being published (not counted against itself).
   */
  async assert(
    tx: Tx,
    userId: string,
    kind: NewAccountLimitKind,
    options: { readonly excludeListingId?: string } = {},
  ): Promise<void> {
    const settings = await this.settings.current();
    const account = await this.account(tx, userId);
    if (account === undefined || !isNewAccount(account.createdAt, account.now, settings)) return;
    const since = new Date(account.now.getTime() - DAY_MS);
    const window = await this.windowCount(tx, userId, kind, since, options.excludeListingId);
    const activity: NewAccountActivity = {
      accountCreatedAt: account.createdAt,
      now: account.now,
      last24h: window.value,
      oldestLast24hAt: toDate(window.oldest),
      ...(kind === 'listing'
        ? { activeListings: await this.liveListings(tx, userId, options.excludeListingId) }
        : {}),
    };
    const result = newAccountLimitCheck(kind, activity, settings);
    if (!result.ok) throw new NewAccountLimitException(result.code, result.retryAt);
  }

  private async account(
    tx: Tx,
    userId: string,
  ): Promise<{ createdAt: Date; now: Date } | undefined> {
    const [row] = await tx
      .select({
        createdAt: users.createdAt,
        now: sql<Date | string>`clock_timestamp()`,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (row === undefined) return undefined;
    const now = toDate(row.now);
    return now === null ? undefined : { createdAt: row.createdAt, now };
  }

  private async windowCount(
    tx: Tx,
    userId: string,
    kind: NewAccountLimitKind,
    since: Date,
    excludeListingId: string | undefined,
  ): Promise<WindowCount> {
    switch (kind) {
      case 'listing': {
        const conditions: SQL[] = [eq(listings.sellerId, userId), gte(listings.submittedAt, since)];
        if (excludeListingId !== undefined) conditions.push(ne(listings.id, excludeListingId));
        const [row] = await tx
          .select({
            value: count(),
            oldest: sql<Date | string | null>`min(${listings.submittedAt})`,
          })
          .from(listings)
          .where(and(...conditions));
        return row ?? { value: 0, oldest: null };
      }
      case 'conversation': {
        const [row] = await tx
          .select({
            value: count(),
            oldest: sql<Date | string | null>`min(${conversations.createdAt})`,
          })
          .from(conversations)
          .where(and(eq(conversations.buyerId, userId), gte(conversations.createdAt, since)));
        return row ?? { value: 0, oldest: null };
      }
      case 'negotiation': {
        const [row] = await tx
          .select({
            value: count(),
            oldest: sql<Date | string | null>`min(${negotiations.createdAt})`,
          })
          .from(negotiations)
          .where(and(eq(negotiations.buyerId, userId), gte(negotiations.createdAt, since)));
        return row ?? { value: 0, oldest: null };
      }
    }
  }

  private async liveListings(
    tx: Tx,
    userId: string,
    excludeListingId: string | undefined,
  ): Promise<number> {
    const conditions: SQL[] = [
      eq(listings.sellerId, userId),
      inArray(listings.status, [...LIVE_STATUSES]),
    ];
    if (excludeListingId !== undefined) conditions.push(ne(listings.id, excludeListingId));
    const [row] = await tx
      .select({ value: count() })
      .from(listings)
      .where(and(...conditions));
    return row?.value ?? 0;
  }
}
