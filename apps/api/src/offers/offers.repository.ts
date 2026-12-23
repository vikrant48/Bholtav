import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  type Conversation as ConversationRow,
  conversations,
  type Database,
  desc,
  eq,
  inArray,
  type Listing,
  listings,
  type Message as MessageRow,
  messages,
  type Negotiation,
  negotiations,
  type NewNegotiation,
  type NewOffer,
  type NewReservation,
  type Offer,
  offers,
  type Reservation,
  reservations,
  type SQL,
  sql,
  type StoredOfferMessageData,
  type StoredSystemMessageData,
  type Tx,
  type User,
  users,
} from '@bholtav/db';
import type { ChatRole } from '@bholtav/validation';
import type { MessageRecord } from '../chat/chat.repository.js';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { DATABASE } from '../database/database.module.js';

type Executor = Database['primary'] | Tx;

/** What the offer rules need to know about a listing. Never leaves the API as it is. */
export interface OfferListing {
  readonly id: string;
  readonly sellerId: string;
  readonly status: Listing['status'];
  readonly pricePaise: number | null;
  /** The hidden minimum price: an input of the auto-decline rule only, never returned. */
  readonly minPricePaise: number | null;
  readonly openToOffers: boolean;
  readonly sellerStatus: User['status'];
}

/** The state of a listing that offer views depend on. */
export interface ListingOfferContext {
  readonly status: Listing['status'];
  /** The buyer of the listing's active reservation, if any. */
  readonly reservedBuyerId: string | null;
}

/** A buyer's negotiations on one listing, for the start rules (cooldown, rolling limit). */
export interface BuyerHistory {
  readonly hasOpen: boolean;
  /** `closed_at` of the newest negotiation that ended declined, expired or withdrawn. */
  readonly lastEndedAt: Date | null;
  /** Negotiations created since the window start, and the oldest of them. */
  readonly recentCount: number;
  readonly oldestRecentCreatedAt: Date | null;
}

/** A negotiation with its `updated_at` at full precision (list cursor). */
export interface NegotiationRecord {
  readonly row: Negotiation;
  readonly updatedAtExact: string;
}

function toDate(value: Date | string | null): Date | null {
  if (value === null) return null;
  return value instanceof Date ? value : new Date(value);
}

const offerListingColumns = {
  id: listings.id,
  sellerId: listings.sellerId,
  status: listings.status,
  pricePaise: listings.pricePaise,
  minPricePaise: listings.minPricePaise,
  openToOffers: listings.openToOffers,
  sellerStatus: users.status,
};

/**
 * Bargaining (Step 15): negotiations, offers, reservations, and the chat rows an offer change
 * writes (offer cards, system notices).
 *
 * Writers lock in ONE fixed order, so concurrent changes of a listing never deadlock:
 * the listing (`lockListing`), then the negotiation (`lockNegotiation`), then the listing's active
 * reservation (`lockActiveReservation` / `lockReservation`), then conversations. The worker
 * (expiry jobs) uses the same order.
 *
 * Reads use the primary: apps fetch right after a realtime event sent after the commit.
 */
@Injectable()
export class OffersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  // ---- Clock and locks -------------------------------------------------------------------------

  /** The database clock now (not the transaction start: locks may have been waited for). */
  async clock(tx: Tx): Promise<Date> {
    const result = await tx.execute<{ now: Date | string }>(sql`SELECT clock_timestamp() AS now`);
    const now = toDate(result.rows[0]?.now ?? null);
    if (now === null) throw new Error('clock_timestamp() returned no row');
    return now;
  }

  async findListing(executor: Executor, listingId: string): Promise<OfferListing | undefined> {
    const [row] = await executor
      .select(offerListingColumns)
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(eq(listings.id, listingId));
    return row;
  }

  /** Lock 1 of 4: the listing (`SELECT … FOR UPDATE`). Serialises every offer change of it. */
  async lockListing(tx: Tx, listingId: string): Promise<OfferListing | undefined> {
    const [row] = await tx
      .select(offerListingColumns)
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(eq(listings.id, listingId))
      .for('update', { of: listings });
    return row;
  }

  async findNegotiation(executor: Executor, id: string): Promise<Negotiation | undefined> {
    const [row] = await executor.select().from(negotiations).where(eq(negotiations.id, id));
    return row;
  }

  /** Lock 2 of 4: the negotiation. */
  async lockNegotiation(tx: Tx, id: string): Promise<Negotiation | undefined> {
    const [row] = await tx.select().from(negotiations).where(eq(negotiations.id, id)).for('update');
    return row;
  }

  /** Lock 3 of 4: the listing's active reservation, if any. */
  async lockActiveReservation(tx: Tx, listingId: string): Promise<Reservation | undefined> {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.listingId, listingId), eq(reservations.status, 'active')))
      .for('update');
    return row;
  }

  async findReservation(executor: Executor, id: string): Promise<Reservation | undefined> {
    const [row] = await executor.select().from(reservations).where(eq(reservations.id, id));
    return row;
  }

  /** Lock 3 of 4 (cancelling): the reservation itself. */
  async lockReservation(tx: Tx, id: string): Promise<Reservation | undefined> {
    const [row] = await tx.select().from(reservations).where(eq(reservations.id, id)).for('update');
    return row;
  }

  /** Lock 4 of 4: a conversation (messages get increasing times in commit order). */
  async lockConversation(tx: Tx, id: string): Promise<ConversationRow | undefined> {
    const [row] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .for('update');
    return row;
  }

  /**
   * The buyer's chat about the listing, created if needed (like `POST /v1/conversations`), and
   * locked. The listing is already locked by the caller.
   */
  async lockOrCreateConversation(
    tx: Tx,
    values: { listingId: string; buyerId: string; sellerId: string },
  ): Promise<ConversationRow> {
    await tx
      .insert(conversations)
      .values(values)
      .onConflictDoNothing({ target: [conversations.listingId, conversations.buyerId] });
    const [row] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.listingId, values.listingId),
          eq(conversations.buyerId, values.buyerId),
        ),
      )
      .for('update');
    if (row === undefined) throw new Error('conversation vanished');
    return row;
  }

  // ---- Reads -----------------------------------------------------------------------------------

  /** The buyer's open negotiation on the listing, if any. */
  async findOpenNegotiation(
    executor: Executor,
    listingId: string,
    buyerId: string,
  ): Promise<Negotiation | undefined> {
    const [row] = await executor
      .select()
      .from(negotiations)
      .where(
        and(
          eq(negotiations.listingId, listingId),
          eq(negotiations.buyerId, buyerId),
          inArray(negotiations.status, ['awaiting_seller', 'awaiting_buyer']),
        ),
      );
    return row;
  }

  async buyerHistory(
    executor: Executor,
    listingId: string,
    buyerId: string,
    windowStart: Date,
  ): Promise<BuyerHistory> {
    const result = await executor.execute<{
      hasOpen: boolean | null;
      lastEndedAt: Date | string | null;
      recentCount: string | number;
      oldestRecentCreatedAt: Date | string | null;
    }>(sql`
      SELECT
        COALESCE(bool_or(${negotiations.status} IN ('awaiting_seller', 'awaiting_buyer')), false)
          AS "hasOpen",
        max(${negotiations.closedAt})
          FILTER (WHERE ${negotiations.status} IN ('declined', 'expired', 'withdrawn'))
          AS "lastEndedAt",
        count(*) FILTER (WHERE ${negotiations.createdAt} >= ${windowStart.toISOString()}::timestamptz)
          AS "recentCount",
        min(${negotiations.createdAt})
          FILTER (WHERE ${negotiations.createdAt} >= ${windowStart.toISOString()}::timestamptz)
          AS "oldestRecentCreatedAt"
      FROM ${negotiations}
      WHERE ${negotiations.listingId} = ${listingId}::uuid
        AND ${negotiations.buyerId} = ${buyerId}::uuid`);
    const row = result.rows[0];
    return {
      hasOpen: row?.hasOpen === true,
      lastEndedAt: toDate(row?.lastEndedAt ?? null),
      recentCount: Number(row?.recentCount ?? 0),
      oldestRecentCreatedAt: toDate(row?.oldestRecentCreatedAt ?? null),
    };
  }

  /** Open negotiations of a listing (backup offers while it is reserved). */
  async openNegotiationsOfListing(executor: Executor, listingId: string): Promise<Negotiation[]> {
    return executor
      .select()
      .from(negotiations)
      .where(
        and(
          eq(negotiations.listingId, listingId),
          inArray(negotiations.status, ['awaiting_seller', 'awaiting_buyer']),
        ),
      )
      .orderBy(asc(negotiations.id));
  }

  async negotiationsByIds(executor: Executor, ids: readonly string[]): Promise<Negotiation[]> {
    if (ids.length === 0) return [];
    return executor
      .select()
      .from(negotiations)
      .where(inArray(negotiations.id, [...new Set(ids)]));
  }

  /** The offers of these negotiations, oldest first. */
  async offersOf(
    executor: Executor,
    negotiationIds: readonly string[],
  ): Promise<Map<string, Offer[]>> {
    const byNegotiation = new Map<string, Offer[]>();
    if (negotiationIds.length === 0) return byNegotiation;
    const rows = await executor
      .select()
      .from(offers)
      .where(inArray(offers.negotiationId, [...new Set(negotiationIds)]))
      .orderBy(asc(offers.createdAt), asc(offers.id));
    for (const row of rows) {
      const list = byNegotiation.get(row.negotiationId) ?? [];
      list.push(row);
      byNegotiation.set(row.negotiationId, list);
    }
    return byNegotiation;
  }

  async offersByIds(executor: Executor, ids: readonly string[]): Promise<Map<string, Offer>> {
    if (ids.length === 0) return new Map();
    const rows = await executor
      .select()
      .from(offers)
      .where(inArray(offers.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The reservations made by these negotiations (at most one each). */
  async reservationsOf(
    executor: Executor,
    negotiationIds: readonly string[],
  ): Promise<Map<string, Reservation>> {
    if (negotiationIds.length === 0) return new Map();
    const rows = await executor
      .select()
      .from(reservations)
      .where(inArray(reservations.negotiationId, [...new Set(negotiationIds)]));
    return new Map(
      rows.flatMap((row) =>
        row.negotiationId === null ? [] : [[row.negotiationId, row] as const],
      ),
    );
  }

  /** Status and active reservation buyer of these listings. */
  async listingContexts(
    executor: Executor,
    listingIds: readonly string[],
  ): Promise<Map<string, ListingOfferContext>> {
    if (listingIds.length === 0) return new Map();
    const rows = await executor
      .select({
        id: listings.id,
        status: listings.status,
        reservedBuyerId: reservations.buyerId,
      })
      .from(listings)
      .leftJoin(
        reservations,
        and(eq(reservations.listingId, listings.id), eq(reservations.status, 'active')),
      )
      .where(inArray(listings.id, [...new Set(listingIds)]));
    return new Map(
      rows.map((row) => [row.id, { status: row.status, reservedBuyerId: row.reservedBuyerId }]),
    );
  }

  /** The active reservation of a listing (unlocked read). */
  async findActiveReservation(
    executor: Executor,
    listingId: string,
  ): Promise<Reservation | undefined> {
    const [row] = await executor
      .select()
      .from(reservations)
      .where(and(eq(reservations.listingId, listingId), eq(reservations.status, 'active')));
    return row;
  }

  /**
   * One page of the user's negotiations (as buyer, seller or both), recently changed first, after
   * the keyset position.
   */
  async pageForUser(
    userId: string,
    filter: { readonly role: ChatRole | undefined; readonly open: boolean | undefined },
    after: TimeKeyset | null,
    limit: number,
  ): Promise<NegotiationRecord[]> {
    const member: SQL =
      filter.role === 'buyer'
        ? eq(negotiations.buyerId, userId)
        : filter.role === 'seller'
          ? eq(negotiations.sellerId, userId)
          : sql`(${negotiations.buyerId} = ${userId}::uuid OR ${negotiations.sellerId} = ${userId}::uuid)`;
    const openStatuses = ['awaiting_seller', 'awaiting_buyer'] as const;
    const conditions = [
      member,
      filter.open === undefined
        ? undefined
        : filter.open
          ? inArray(negotiations.status, [...openStatuses])
          : sql`${negotiations.status} NOT IN ('awaiting_seller', 'awaiting_buyer')`,
      after === null ? undefined : afterKeyset(negotiations.updatedAt, negotiations.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({ row: negotiations, updatedAtExact: exactTimestamp(negotiations.updatedAt) })
      .from(negotiations)
      .where(and(...conditions))
      .orderBy(desc(negotiations.updatedAt), desc(negotiations.id))
      .limit(limit);
  }

  // ---- Writes ----------------------------------------------------------------------------------

  async insertNegotiation(tx: Tx, values: NewNegotiation): Promise<Negotiation> {
    const [row] = await tx.insert(negotiations).values(values).returning();
    if (row === undefined) throw new Error('negotiation insert returned no row');
    return row;
  }

  async updateNegotiation(
    tx: Tx,
    id: string,
    values: Partial<
      Pick<
        Negotiation,
        | 'status'
        | 'declineReason'
        | 'proposals'
        | 'agreedPricePaise'
        | 'currentOfferId'
        | 'expiresAt'
        | 'closedAt'
      >
    >,
  ): Promise<Negotiation> {
    const [row] = await tx
      .update(negotiations)
      .set(values)
      .where(eq(negotiations.id, id))
      .returning();
    if (row === undefined) throw new Error('negotiation vanished');
    return row;
  }

  async insertOffer(tx: Tx, values: NewOffer): Promise<Offer> {
    const [row] = await tx.insert(offers).values(values).returning();
    if (row === undefined) throw new Error('offer insert returned no row');
    return row;
  }

  async updateOffer(
    tx: Tx,
    id: string,
    values: Partial<Pick<Offer, 'status' | 'acceptedPricePaise' | 'respondedAt'>>,
  ): Promise<Offer> {
    const [row] = await tx.update(offers).set(values).where(eq(offers.id, id)).returning();
    if (row === undefined) throw new Error('offer vanished');
    return row;
  }

  async insertReservation(tx: Tx, values: NewReservation): Promise<Reservation> {
    const [row] = await tx.insert(reservations).values(values).returning();
    if (row === undefined) throw new Error('reservation insert returned no row');
    return row;
  }

  async updateReservation(
    tx: Tx,
    id: string,
    values: Partial<Pick<Reservation, 'status' | 'cancelledBy' | 'endedAt'>>,
  ): Promise<Reservation> {
    const [row] = await tx
      .update(reservations)
      .set(values)
      .where(eq(reservations.id, id))
      .returning();
    if (row === undefined) throw new Error('reservation vanished');
    return row;
  }

  /**
   * Moves an active reservation's deadline (Step 17: a meet-in-person order keeps the listing
   * reserved until its meetup deadline). The trigger allows only this change of an active one.
   */
  async extendReservation(tx: Tx, id: string, expiresAt: Date): Promise<Reservation> {
    const [row] = await tx
      .update(reservations)
      .set({ expiresAt })
      .where(and(eq(reservations.id, id), eq(reservations.status, 'active')))
      .returning();
    if (row === undefined) throw new Error('reservation vanished');
    return row;
  }

  /** A listing status change of the offer flow (active ↔ reserved; the trigger checks it). */
  async setListingStatus(tx: Tx, listingId: string, status: 'active' | 'reserved'): Promise<void> {
    await tx.update(listings).set({ status }).where(eq(listings.id, listingId));
  }

  /** A deal: contact details may be shared in this chat from now on (brief §5, §8.19). */
  async markDealAccepted(tx: Tx, conversationId: string, at: Date): Promise<void> {
    await tx
      .update(conversations)
      .set({
        dealAcceptedAt: sql`COALESCE(${conversations.dealAcceptedAt}, ${at.toISOString()}::timestamptz)`,
      })
      .where(eq(conversations.id, conversationId));
  }

  /**
   * An offer card from a member (the conversation is locked by the caller). Like a member's chat
   * message it becomes the conversation's newest message and is unread for the other member. No
   * `chat.message_created` event: the `offer.*` events carry it (push, Step 16).
   */
  async insertOfferCard(
    tx: Tx,
    conversation: Pick<ConversationRow, 'id'>,
    senderId: string,
    recipientRole: ChatRole,
    data: StoredOfferMessageData,
  ): Promise<MessageRecord> {
    const { message, createdAtExact } = await this.insertMessage(tx, {
      conversationId: conversation.id,
      senderId,
      type: 'offer',
      data,
    });
    const unread =
      recipientRole === 'buyer'
        ? { buyerUnreadCount: sql`${conversations.buyerUnreadCount} + 1` }
        : { sellerUnreadCount: sql`${conversations.sellerUnreadCount} + 1` };
    await tx
      .update(conversations)
      .set({
        lastMessageAt: sql`${createdAtExact}::timestamptz`,
        lastMessageId: message.id,
        lastMessageSenderId: senderId,
        lastMessageType: 'offer',
        lastMessagePreview: null,
        ...unread,
      })
      .where(eq(conversations.id, conversation.id));
    return { row: message, createdAtExact };
  }

  /**
   * A system notice in a conversation (locked by the caller). Newest message, not unread (like the
   * worker's notices).
   */
  async insertSystemMessage(
    tx: Tx,
    conversationId: string,
    data: StoredSystemMessageData,
  ): Promise<MessageRecord> {
    const { message, createdAtExact } = await this.insertMessage(tx, {
      conversationId,
      senderId: null,
      type: 'system',
      data,
    });
    await tx
      .update(conversations)
      .set({
        lastMessageAt: sql`${createdAtExact}::timestamptz`,
        lastMessageId: message.id,
        lastMessageSenderId: null,
        lastMessageType: 'system',
        lastMessagePreview: null,
      })
      .where(eq(conversations.id, conversationId));
    return { row: message, createdAtExact };
  }

  /** `created_at` is the clock at the insert (after the conversation lock), as in chat. */
  private async insertMessage(
    tx: Tx,
    values: {
      conversationId: string;
      senderId: string | null;
      type: 'offer' | 'system';
      data: StoredOfferMessageData | StoredSystemMessageData;
    },
  ): Promise<{ message: MessageRow; createdAtExact: string }> {
    const [inserted] = await tx
      .insert(messages)
      .values({ ...values, body: null, mediaId: null, createdAt: sql`clock_timestamp()` })
      .returning({
        id: messages.id,
        conversationId: messages.conversationId,
        senderId: messages.senderId,
        type: messages.type,
        body: messages.body,
        mediaId: messages.mediaId,
        data: messages.data,
        createdAt: messages.createdAt,
        createdAtExact: exactTimestamp(messages.createdAt),
      });
    if (inserted === undefined) throw new Error('message insert returned no row');
    const { createdAtExact, ...message } = inserted;
    return { message, createdAtExact };
  }
}
