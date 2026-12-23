import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  type Database,
  eq,
  inArray,
  listings,
  type Negotiation,
  negotiations,
  type NegotiationDeclineReason,
  type Offer,
  type OfferRowStatus,
  offers,
  type Reservation,
  type ReservationCanceller,
  reservations,
  type ReservationStatus,
  sql,
  type StoredSystemMessageData,
  type Tx,
} from '@bholtav/db';
import type { ListingStatus } from '@bholtav/shared-types';
import { OPEN_NEGOTIATION_STATUSES } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

/** The listing columns bargaining jobs need (never the hidden minimum price). */
export interface LockedListing {
  readonly id: string;
  readonly sellerId: string;
  readonly status: ListingStatus;
}

/** A row due for expiry, and where the expiry sweep continues. */
export interface DueRow {
  readonly id: string;
  readonly listingId: string;
  readonly expiresAt: Date;
}

/** A system message saved into one conversation. */
export interface SavedSystemMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly createdAt: Date;
}

/** How a negotiation is closed by the system. */
export interface NegotiationClose {
  readonly status: Negotiation['status'];
  readonly declineReason: NegotiationDeclineReason | null;
  /** The new status of its pending offer. */
  readonly offerStatus: OfferRowStatus;
}

/** The facts members' views need besides the negotiation rows. */
export interface ViewContext {
  readonly offersByNegotiation: ReadonlyMap<string, readonly Offer[]>;
  readonly reservationByNegotiation: ReadonlyMap<string, Reservation>;
  readonly listingStatus: ReadonlyMap<string, ListingStatus>;
  /** Listing → buyer of its active reservation. */
  readonly reservedBuyer: ReadonlyMap<string, string>;
}

interface LockOptions {
  /** Skip a row another transaction holds instead of waiting (sweeps retry it on the next run). */
  readonly skipLocked: boolean;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

const OPEN = [...OPEN_NEGOTIATION_STATUSES];

/**
 * Bargaining rows for the worker (Step 15): expiry sweeps and listing changes. On the primary:
 * every job writes.
 *
 * Lock order, the same as the API's offers service so the two never deadlock: (1) the listing,
 * (2) the negotiation(s), (3) the active reservation. Conversations are locked last, when a system
 * message is written.
 */
@Injectable()
export class OffersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The database clock (`now()` of the transaction): every deadline is compared with it. */
  async now(tx: Tx): Promise<Date> {
    const result = await tx.execute<{ now: Date | string }>(sql`SELECT now() AS now`);
    const row = result.rows[0];
    if (row === undefined) throw new Error('SELECT now() returned no row');
    return toDate(row.now);
  }

  /**
   * Open negotiations whose pending offer's deadline has passed, by deadline, after
   * `(afterExpiresAt, afterId)` (keyset paging: rows skipped because they were busy are retried on
   * the next run). Not locked.
   */
  async dueNegotiations(
    after: { readonly expiresAt: Date; readonly id: string } | null,
    limit: number,
  ): Promise<DueRow[]> {
    const result = await this.database.primary.execute<{
      id: string;
      listingId: string;
      expiresAt: Date | string;
    }>(sql`
      SELECT id, listing_id AS "listingId", expires_at AS "expiresAt"
      FROM negotiations
      WHERE status IN ('awaiting_seller', 'awaiting_buyer')
        AND expires_at <= now()
        ${after === null ? sql`` : sql`AND (expires_at, id) > (${after.expiresAt.toISOString()}::timestamptz, ${after.id}::uuid)`}
      ORDER BY expires_at, id
      LIMIT ${limit}`);
    return result.rows.map((row) => ({ ...row, expiresAt: toDate(row.expiresAt) }));
  }

  /** Active reservations whose time ran out, by deadline (keyset paging like `dueNegotiations`). */
  async dueReservations(
    after: { readonly expiresAt: Date; readonly id: string } | null,
    limit: number,
  ): Promise<DueRow[]> {
    const result = await this.database.primary.execute<{
      id: string;
      listingId: string;
      expiresAt: Date | string;
    }>(sql`
      SELECT id, listing_id AS "listingId", expires_at AS "expiresAt"
      FROM reservations r
      WHERE status = 'active'
        AND expires_at <= now()
        -- Step 17: a meet-in-person order keeps its reservation until the order ends.
        AND NOT EXISTS (
          SELECT 1 FROM orders o
          WHERE o.reservation_id = r.id AND o.status = 'awaiting_meetup'
        )
        ${after === null ? sql`` : sql`AND (expires_at, id) > (${after.expiresAt.toISOString()}::timestamptz, ${after.id}::uuid)`}
      ORDER BY expires_at, id
      LIMIT ${limit}`);
    return result.rows.map((row) => ({ ...row, expiresAt: toDate(row.expiresAt) }));
  }

  /** (1) Locks the listing. Undefined when it does not exist (or is busy, with `skipLocked`). */
  async lockListing(tx: Tx, id: string, options: LockOptions): Promise<LockedListing | undefined> {
    const [row] = await tx
      .select({ id: listings.id, sellerId: listings.sellerId, status: listings.status })
      .from(listings)
      .where(eq(listings.id, id))
      .for('update', options.skipLocked ? { skipLocked: true } : {});
    return row;
  }

  /** (2) Locks one negotiation. */
  async lockNegotiation(
    tx: Tx,
    id: string,
    options: LockOptions,
  ): Promise<Negotiation | undefined> {
    const [row] = await tx
      .select()
      .from(negotiations)
      .where(eq(negotiations.id, id))
      .for('update', options.skipLocked ? { skipLocked: true } : {});
    return row;
  }

  /** (2) Locks the next `limit` open negotiations of a listing (ID order). */
  lockOpenNegotiationsOfListing(tx: Tx, listingId: string, limit: number): Promise<Negotiation[]> {
    return tx
      .select()
      .from(negotiations)
      .where(and(eq(negotiations.listingId, listingId), inArray(negotiations.status, OPEN)))
      .orderBy(asc(negotiations.id))
      .limit(limit)
      .for('update');
  }

  /**
   * The open negotiations of a listing, not locked: the caller holds the listing lock, which every
   * change of a negotiation takes first, so they cannot change meanwhile.
   */
  openNegotiationsOfListing(tx: Tx, listingId: string): Promise<Negotiation[]> {
    return tx
      .select()
      .from(negotiations)
      .where(and(eq(negotiations.listingId, listingId), inArray(negotiations.status, OPEN)))
      .orderBy(asc(negotiations.id));
  }

  /** A negotiation, not locked (closed negotiations never change). */
  async negotiation(tx: Tx, id: string): Promise<Negotiation | undefined> {
    const [row] = await tx.select().from(negotiations).where(eq(negotiations.id, id));
    return row;
  }

  /** (3) Locks one reservation. */
  async lockReservation(
    tx: Tx,
    id: string,
    options: LockOptions,
  ): Promise<Reservation | undefined> {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(eq(reservations.id, id))
      .for('update', options.skipLocked ? { skipLocked: true } : {});
    return row;
  }

  /** (3) Locks the listing's active reservation, if any. */
  async lockActiveReservation(tx: Tx, listingId: string): Promise<Reservation | undefined> {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.listingId, listingId), eq(reservations.status, 'active')))
      .for('update');
    return row;
  }

  /**
   * Closes an open negotiation (locked by the caller): its pending offer gets `offerStatus`, the
   * negotiation its final status (no deadline any more, `closed_at` = now). The database triggers
   * refuse anything the state machine does not allow.
   */
  async closeNegotiation(
    tx: Tx,
    negotiation: Negotiation,
    close: NegotiationClose,
    now: Date,
  ): Promise<Negotiation> {
    await tx
      .update(offers)
      .set({ status: close.offerStatus, respondedAt: now })
      .where(and(eq(offers.negotiationId, negotiation.id), eq(offers.status, 'pending')));
    const [row] = await tx
      .update(negotiations)
      .set({
        status: close.status,
        declineReason: close.declineReason,
        expiresAt: null,
        closedAt: now,
      })
      .where(eq(negotiations.id, negotiation.id))
      .returning();
    if (row === undefined) throw new Error(`Negotiation ${negotiation.id} disappeared`);
    return row;
  }

  /** Ends an active reservation (locked by the caller). */
  async endReservation(
    tx: Tx,
    id: string,
    status: Exclude<ReservationStatus, 'active'>,
    cancelledBy: ReservationCanceller | null,
    now: Date,
  ): Promise<Reservation> {
    const [row] = await tx
      .update(reservations)
      .set({ status, cancelledBy, endedAt: now })
      .where(eq(reservations.id, id))
      .returning();
    if (row === undefined) throw new Error(`Reservation ${id} disappeared`);
    return row;
  }

  /** A reserved listing (locked by the caller) is available again. */
  async releaseListing(tx: Tx, listingId: string): Promise<boolean> {
    const rows = await tx
      .update(listings)
      .set({ status: 'active' })
      .where(and(eq(listings.id, listingId), eq(listings.status, 'reserved')))
      .returning({ id: listings.id });
    return rows.length > 0;
  }

  /**
   * Saves a system message into one conversation and makes it the conversation's last message,
   * like the chat notices of Step 14 (the conversation row is locked by the UPDATE; unread counts
   * do not change: notices are not unread messages). Exactly once per state change: it is written
   * in the transaction that changes the negotiation or reservation.
   */
  async insertSystemMessage(
    tx: Tx,
    conversationId: string,
    data: StoredSystemMessageData,
  ): Promise<SavedSystemMessage> {
    // Lock first, then take clock_timestamp(): the notice is newer than any message committed
    // before it, so last_message_* never moves back.
    await tx.execute(
      sql`SELECT id FROM conversations WHERE id = ${conversationId}::uuid FOR UPDATE`,
    );
    const result = await tx.execute<{
      messageId: string;
      conversationId: string;
      createdAt: Date | string;
    }>(sql`
      WITH inserted AS (
        INSERT INTO messages (conversation_id, sender_id, type, data, created_at)
        VALUES (${conversationId}::uuid, NULL, 'system', ${JSON.stringify(data)}::jsonb,
          clock_timestamp())
        RETURNING id, conversation_id, created_at
      ), updated AS (
        UPDATE conversations c
        SET last_message_at = i.created_at,
            last_message_id = i.id,
            last_message_sender_id = NULL,
            last_message_type = 'system',
            last_message_preview = NULL
        FROM inserted i
        WHERE c.id = i.conversation_id
          AND (c.last_message_at IS NULL OR c.last_message_at <= i.created_at)
        RETURNING c.id
      )
      SELECT i.id AS "messageId", i.conversation_id AS "conversationId", i.created_at AS "createdAt"
      FROM inserted i`);
    const row = result.rows[0];
    if (row === undefined) throw new Error(`No system message saved in ${conversationId}`);
    return { ...row, createdAt: toDate(row.createdAt) };
  }

  /** Offers, reservations and listing facts of these negotiations, for the members' views. */
  async viewContext(tx: Tx, negotiationRows: readonly Negotiation[]): Promise<ViewContext> {
    const offersByNegotiation = new Map<string, Offer[]>();
    const reservationByNegotiation = new Map<string, Reservation>();
    const listingStatus = new Map<string, ListingStatus>();
    const reservedBuyer = new Map<string, string>();
    if (negotiationRows.length === 0) {
      return { offersByNegotiation, reservationByNegotiation, listingStatus, reservedBuyer };
    }
    const negotiationIds = [...new Set(negotiationRows.map((row) => row.id))];
    const listingIds = [...new Set(negotiationRows.map((row) => row.listingId))];
    // One after the other: a transaction is one connection.
    const offerRows = await tx
      .select()
      .from(offers)
      .where(inArray(offers.negotiationId, negotiationIds))
      .orderBy(asc(offers.createdAt), asc(offers.id));
    const ownReservations = await tx
      .select()
      .from(reservations)
      .where(inArray(reservations.negotiationId, negotiationIds));
    const listingRows = await tx
      .select({ id: listings.id, status: listings.status })
      .from(listings)
      .where(inArray(listings.id, listingIds));
    const activeReservations = await tx
      .select({ listingId: reservations.listingId, buyerId: reservations.buyerId })
      .from(reservations)
      .where(and(inArray(reservations.listingId, listingIds), eq(reservations.status, 'active')));
    for (const offer of offerRows) {
      const list = offersByNegotiation.get(offer.negotiationId) ?? [];
      list.push(offer);
      offersByNegotiation.set(offer.negotiationId, list);
    }
    for (const reservation of ownReservations) {
      // Buy now reservations (Step 17) have no negotiation; this query only finds offer ones.
      if (reservation.negotiationId !== null) {
        reservationByNegotiation.set(reservation.negotiationId, reservation);
      }
    }
    for (const listing of listingRows) listingStatus.set(listing.id, listing.status);
    for (const reservation of activeReservations) {
      reservedBuyer.set(reservation.listingId, reservation.buyerId);
    }
    return { offersByNegotiation, reservationByNegotiation, listingStatus, reservedBuyer };
  }
}
