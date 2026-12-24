import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  conversations,
  type Database,
  desc,
  devices,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  listings,
  lte,
  messages,
  negotiations,
  notificationSettings,
  notifications,
  offers,
  profiles,
  reservations,
  sellerPayoutAccounts,
  sql,
  users,
} from '@bholtav/db';
import type { ListingStatus, MessageType, OfferStatus } from '@bholtav/shared-types';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_RETENTION_DAYS,
  type NotificationContent,
  type NotificationSettings,
  type PayoutAccountStatus,
} from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** A payout account as its seller notice needs it (Step 20). */
export interface PayoutAccountNoticeContext {
  readonly status: PayoutAccountStatus;
  /** Field names Razorpay asks the seller to clarify (no values). */
  readonly fields: readonly string[];
}

/** Who a push goes to: their settings and language, and whether the account can get pushes. */
export interface PushRecipient {
  readonly active: boolean;
  /** `profiles.preferred_language` (null without a profile). */
  readonly language: string | null;
  readonly settings: NotificationSettings;
}

/** A signed-in device with a push token. */
export interface PushDevice {
  readonly id: string;
  readonly token: string;
}

/** A notification center row to write once (`dedupeKey`: e.g. outbox event + recipient). */
export interface NewCenterNotification {
  readonly userId: string;
  readonly content: NotificationContent;
  readonly dedupeKey: string;
}

/** A saved notification center row. */
export interface SavedCenterNotification {
  readonly id: string;
  readonly userId: string;
  readonly content: NotificationContent;
}

/** What a batched chat push needs. */
export interface ChatPushContext {
  /** The recipient's unread messages in the conversation (0: read meanwhile). */
  readonly unreadCount: number;
  readonly senderName: string | null;
  /** The newest message of the other member. */
  readonly latest: { readonly type: MessageType; readonly body: string | null } | null;
}

/** The state an offer event is mapped to notifications from (read when the job runs). */
export interface OfferEventContext {
  readonly conversationId: string;
  readonly listingTitle: string;
  readonly listingStatus: ListingStatus;
  readonly negotiationStatus: OfferStatus;
  /** The offer the event is about (`payload.offerId`, or the negotiation's current offer). */
  readonly offer: {
    readonly kind: 'buyer_range' | 'seller_counter';
    readonly minPaise: number | null;
    readonly maxPaise: number | null;
    readonly pricePaise: number | null;
    readonly acceptedPricePaise: number | null;
  } | null;
  readonly reservation: {
    readonly status: 'active' | 'completed' | 'expired' | 'cancelled';
    /** `moderation` (Step 19): a moderator removed the listing. */
    readonly cancelledBy: 'buyer' | 'seller' | 'moderation' | null;
  } | null;
}

/** A buyer with an open negotiation on a listing (a backup buyer while it was reserved). */
export interface OpenNegotiationBuyer {
  readonly buyerId: string;
  readonly conversationId: string;
}

/** Rows written by redelivered events are found by ID in this window (job retries are shorter). */
const DEDUPE_WINDOW_DAYS = 7;
/** Most devices pushed to per user (newest tokens first). */
const MAX_DEVICES_PER_USER = 20;

const withinRetention = sql`${notifications.createdAt} >= now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`;

/**
 * A UUID (version 8, RFC 9562) derived from `key`: the same event and recipient always give the
 * same notification ID, so a redelivered outbox event never writes a second row.
 */
export function stableNotificationId(key: string): string {
  const hex = createHash('sha256').update(`notification:${key}`).digest('hex').slice(0, 32);
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Database work of push notifications and the notification center (Step 16). Always on the
 * primary: jobs run right after the commits that trigger them.
 */
@Injectable()
export class NotificationsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  // ── Recipients and devices ────────────────────────────────────────────

  async recipient(userId: string): Promise<PushRecipient | undefined> {
    const [row] = await this.database.primary
      .select({
        status: users.status,
        language: profiles.preferredLanguage,
        settings: notificationSettings,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(notificationSettings, eq(notificationSettings.userId, users.id))
      .where(eq(users.id, userId));
    if (row === undefined) return undefined;
    const stored = row.settings;
    const settings: NotificationSettings =
      stored === null
        ? DEFAULT_NOTIFICATION_SETTINGS
        : {
            push: {
              messages: stored.pushMessages,
              offers: stored.pushOffers,
              savedSearches: stored.pushSavedSearches,
              priceDrops: stored.pushPriceDrops,
              orders: stored.pushOrders,
              listings: stored.pushListings,
            },
            quietHours: {
              enabled: stored.quietHoursEnabled,
              startMinute: stored.quietStartMinute,
              endMinute: stored.quietEndMinute,
              timezone: stored.timezone,
            },
          };
    return { active: row.status === 'active', language: row.language, settings };
  }

  /** The user's signed-in devices with a push token, newest token first. */
  async pushDevices(userId: string): Promise<PushDevice[]> {
    const rows = await this.database.primary
      .select({ id: devices.id, token: devices.pushToken })
      .from(devices)
      .where(
        and(eq(devices.userId, userId), isNull(devices.revokedAt), isNotNull(devices.pushToken)),
      )
      .orderBy(desc(devices.pushTokenUpdatedAt))
      .limit(MAX_DEVICES_PER_USER);
    return rows.flatMap((row) => (row.token === null ? [] : [{ id: row.id, token: row.token }]));
  }

  /** Removes a dead push token (only if the device still has that token). */
  async clearPushToken(deviceId: string, token: string): Promise<void> {
    await this.database.primary
      .update(devices)
      .set({ pushToken: null, pushTokenUpdatedAt: sql`now()` })
      .where(and(eq(devices.id, deviceId), eq(devices.pushToken, token)));
  }

  /**
   * Removes a push token reported dead by a receipt, unless the device registered a token after
   * the push was sent (a newer token is not the dead one).
   */
  async clearPushTokenRegisteredBefore(deviceId: string, sentAt: Date): Promise<void> {
    await this.database.primary
      .update(devices)
      .set({ pushToken: null, pushTokenUpdatedAt: sql`now()` })
      .where(
        and(
          eq(devices.id, deviceId),
          isNotNull(devices.pushToken),
          lte(devices.pushTokenUpdatedAt, sentAt),
        ),
      );
  }

  // ── Notification center ───────────────────────────────────────────────

  /**
   * Writes notification center rows, each once: a row whose ID (derived from its `dedupeKey`)
   * already exists is not written again but returned, so a retried job still sends its push.
   */
  async insertOnce(rows: readonly NewCenterNotification[]): Promise<SavedCenterNotification[]> {
    if (rows.length === 0) return [];
    return this.database.primary.transaction(async (tx) => {
      const saved: SavedCenterNotification[] = [];
      for (const row of rows) {
        const id = stableNotificationId(row.dedupeKey);
        // Two deliveries of the same event at once: the second waits, then finds the row.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
        await tx.execute(sql`
          INSERT INTO notifications (id, user_id, type, data)
          SELECT ${id}::uuid, ${row.userId}::uuid, ${row.content.type}, ${JSON.stringify(row.content.data)}::jsonb
          WHERE NOT EXISTS (
            SELECT 1 FROM notifications
            WHERE id = ${id}::uuid
              AND created_at >= now() - make_interval(days => ${DEDUPE_WINDOW_DAYS}))`);
        saved.push({ id, userId: row.userId, content: row.content });
      }
      return saved;
    });
  }

  /** Unread rows per user (within the retention window the API lists). */
  async unreadCounts(userIds: readonly string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>(userIds.map((id) => [id, 0]));
    if (userIds.length === 0) return counts;
    const rows = await this.database.primary
      .select({ userId: notifications.userId, value: sql<number>`count(*)`.mapWith(Number) })
      .from(notifications)
      .where(
        and(
          inArray(notifications.userId, [...new Set(userIds)]),
          isNull(notifications.readAt),
          withinRetention,
        ),
      )
      .groupBy(notifications.userId);
    for (const row of rows) counts.set(row.userId, row.value);
    return counts;
  }

  // ── Chat ──────────────────────────────────────────────────────────────

  async chatPushContext(
    conversationId: string,
    recipientId: string,
  ): Promise<ChatPushContext | undefined> {
    const [conversation] = await this.database.primary
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    if (conversation === undefined) return undefined;
    const isBuyer = conversation.buyerId === recipientId;
    if (!isBuyer && conversation.sellerId !== recipientId) return undefined;
    const senderId = isBuyer ? conversation.sellerId : conversation.buyerId;
    const unreadCount = isBuyer ? conversation.buyerUnreadCount : conversation.sellerUnreadCount;
    if (unreadCount === 0) return { unreadCount, senderName: null, latest: null };

    const [sender] = await this.database.primary
      .select({ name: profiles.displayName })
      .from(profiles)
      .where(eq(profiles.userId, senderId));
    const lastRead = isBuyer ? conversation.buyerLastReadAt : conversation.sellerLastReadAt;
    // Reads always filter on created_at, so only recent partitions are scanned.
    const [latest] = await this.database.primary
      .select({ type: messages.type, body: messages.body })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderId, senderId),
          gte(messages.createdAt, lastRead ?? conversation.createdAt),
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1);
    return { unreadCount, senderName: sender?.name ?? null, latest: latest ?? null };
  }

  // ── Offers ────────────────────────────────────────────────────────────

  async offerEventContext(input: {
    readonly negotiationId: string;
    readonly offerId?: string | undefined;
    readonly reservationId?: string | undefined;
  }): Promise<OfferEventContext | undefined> {
    const [row] = await this.database.primary
      .select({
        conversationId: negotiations.conversationId,
        currentOfferId: negotiations.currentOfferId,
        negotiationStatus: negotiations.status,
        listingTitle: listings.title,
        listingStatus: listings.status,
      })
      .from(negotiations)
      .innerJoin(listings, eq(listings.id, negotiations.listingId))
      .where(eq(negotiations.id, input.negotiationId));
    if (row === undefined) return undefined;

    const offerId = input.offerId ?? row.currentOfferId;
    const [offer] =
      offerId === null
        ? []
        : await this.database.primary
            .select({
              kind: offers.kind,
              minPaise: offers.minPaise,
              maxPaise: offers.maxPaise,
              pricePaise: offers.pricePaise,
              acceptedPricePaise: offers.acceptedPricePaise,
            })
            .from(offers)
            .where(and(eq(offers.id, offerId), eq(offers.negotiationId, input.negotiationId)));
    const [reservation] =
      input.reservationId === undefined
        ? []
        : await this.database.primary
            .select({ status: reservations.status, cancelledBy: reservations.cancelledBy })
            .from(reservations)
            .where(eq(reservations.id, input.reservationId));
    return {
      conversationId: row.conversationId,
      listingTitle: row.listingTitle ?? '',
      listingStatus: row.listingStatus,
      negotiationStatus: row.negotiationStatus,
      offer: offer ?? null,
      reservation: reservation ?? null,
    };
  }

  // ── Orders (Step 17) ──────────────────────────────────────────────────

  /** Title and current status of an order's listing. */
  async orderListing(
    listingId: string,
  ): Promise<{ readonly title: string; readonly status: ListingStatus } | undefined> {
    const [row] = await this.database.primary
      .select({ title: listings.title, status: listings.status })
      .from(listings)
      .where(eq(listings.id, listingId));
    return row === undefined ? undefined : { title: row.title ?? '', status: row.status };
  }

  /** Buyers with an open negotiation on the listing, except `exceptBuyerId`. */
  async openNegotiationBuyers(
    listingId: string,
    exceptBuyerId: string,
  ): Promise<OpenNegotiationBuyer[]> {
    const rows = await this.database.primary
      .select({ buyerId: negotiations.buyerId, conversationId: negotiations.conversationId })
      .from(negotiations)
      .where(
        and(
          eq(negotiations.listingId, listingId),
          inArray(negotiations.status, ['awaiting_seller', 'awaiting_buyer']),
        ),
      );
    return rows.filter((row) => row.buyerId !== exceptBuyerId);
  }

  // ── Payout accounts (Step 20) ─────────────────────────────────────────

  /**
   * The current status of a seller's payout account and the field names Razorpay asks about
   * (never their values). Undefined when the account is gone (account deleted).
   */
  async payoutAccountNotice(userId: string): Promise<PayoutAccountNoticeContext | undefined> {
    const [row] = await this.database.primary
      .select({
        status: sellerPayoutAccounts.status,
        requirements: sellerPayoutAccounts.requirements,
      })
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.userId, userId));
    if (row === undefined) return undefined;
    return {
      status: row.status,
      fields: (row.requirements ?? []).map((requirement) => requirement.field),
    };
  }
}
