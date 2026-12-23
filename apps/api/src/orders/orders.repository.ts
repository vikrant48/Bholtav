import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  auditLogs,
  type Database,
  desc,
  eq,
  inArray,
  listings,
  type NewOrderRow,
  type NewPaymentEvent,
  type NewSellerPayoutAccount,
  type NewSupportTicketRow,
  type OrderRow,
  orders,
  paymentEvents,
  profiles,
  publicMediaUrl,
  type SellerPayoutAccount,
  sellerPayoutAccounts,
  type SQL,
  sql,
  type SupportTicketRow,
  supportTickets,
  type Tx,
  users,
  webhookEvents,
} from '@bholtav/db';
import {
  OPEN_SUPPORT_TICKET_STATUSES,
  type OrderRole,
  type SupportTicketStatus,
} from '@bholtav/validation';
import type { RequestMeta } from '../auth/auth.types.js';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { DATABASE } from '../database/database.module.js';
import { coverPhotosOf } from '../listings/saved-listing.view.js';

type Executor = Database['primary'] | Tx;

/** A row with its `created_at` at full precision (list cursors). */
export interface TimedRecord<T> {
  readonly row: T;
  readonly createdAtExact: string;
}

/** What an order view shows of its listing. */
export interface OrderListingSummary {
  readonly id: string;
  readonly title: string;
  readonly thumbnailUrl: string | null;
}

/** The public face of the other member (never contact details). */
export interface OrderMember {
  readonly id: string;
  readonly displayName: string | null;
}

/** Columns of an order a change may write (the trigger refuses the others). */
export type OrderChange = Partial<
  Pick<
    NewOrderRow,
    | 'status'
    | 'razorpayOrderId'
    | 'razorpayPaymentId'
    | 'razorpayTransferId'
    | 'refundId'
    | 'refundStatus'
    | 'paidAt'
    | 'handoverDeadlineAt'
    | 'handedOverAt'
    | 'releaseAt'
    | 'releasedAt'
    | 'buyerConfirmedAt'
    | 'sellerMarkedCompletedAt'
    | 'buyerMarkedCompletedAt'
    | 'autoCompleteAt'
    | 'completedAt'
    | 'refundedAt'
    | 'cancelledAt'
    | 'cancelReason'
  >
>;

/**
 * Orders, payout accounts, support tickets and the payment log (Step 17).
 *
 * Lock order (same as bargaining, extended): listing → negotiation → reservation → order →
 * support ticket → conversations. The worker's order timers use the same order.
 */
@Injectable()
export class OrdersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  // ---- Orders ----------------------------------------------------------------------------------

  async findOrder(executor: Executor, id: string): Promise<OrderRow | undefined> {
    const [row] = await executor.select().from(orders).where(eq(orders.id, id));
    return row;
  }

  async lockOrder(tx: Tx, id: string): Promise<OrderRow | undefined> {
    const [row] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
    return row;
  }

  async findOrderByRazorpayOrderId(
    executor: Executor,
    razorpayOrderId: string,
  ): Promise<OrderRow | undefined> {
    const [row] = await executor
      .select()
      .from(orders)
      .where(eq(orders.razorpayOrderId, razorpayOrderId));
    return row;
  }

  async findOrderByPaymentId(executor: Executor, paymentId: string): Promise<OrderRow | undefined> {
    const [row] = await executor
      .select()
      .from(orders)
      .where(eq(orders.razorpayPaymentId, paymentId));
    return row;
  }

  async findOrderByRefundId(executor: Executor, refundId: string): Promise<OrderRow | undefined> {
    const [row] = await executor.select().from(orders).where(eq(orders.refundId, refundId));
    return row;
  }

  /** The buyer's open order of a listing, if any (purchase options). */
  async findOpenOrderOfListing(
    executor: Executor,
    listingId: string,
  ): Promise<OrderRow | undefined> {
    const [row] = await executor
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.listingId, listingId),
          inArray(orders.status, ['awaiting_meetup', 'awaiting_payment', 'paid', 'disputed']),
        ),
      );
    return row;
  }

  async insertOrder(tx: Tx, values: NewOrderRow): Promise<OrderRow> {
    const [row] = await tx.insert(orders).values(values).returning();
    if (row === undefined) throw new Error('order insert returned no row');
    return row;
  }

  async updateOrder(tx: Tx, id: string, values: OrderChange): Promise<OrderRow> {
    const [row] = await tx.update(orders).set(values).where(eq(orders.id, id)).returning();
    if (row === undefined) throw new Error('order vanished');
    return row;
  }

  /** The listing is sold (Secure Pay paid / meet in person completed). The trigger checks it. */
  async markListingSold(tx: Tx, listingId: string, at: Date): Promise<void> {
    await tx
      .update(listings)
      .set({ status: 'sold', soldAt: at, updatedAt: sql`now()` })
      .where(eq(listings.id, listingId));
  }

  /** One page of the user's orders on one side, newest first, after the keyset position. */
  async pageForUser(
    userId: string,
    role: OrderRole,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<TimedRecord<OrderRow>[]> {
    const member: SQL = role === 'buyer' ? eq(orders.buyerId, userId) : eq(orders.sellerId, userId);
    const conditions = [
      member,
      after === null ? undefined : afterKeyset(orders.createdAt, orders.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({ row: orders, createdAtExact: exactTimestamp(orders.createdAt) })
      .from(orders)
      .where(and(...conditions))
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(limit);
  }

  /** Title and cover thumbnail of these listings (the order screen's header). */
  async listingSummaries(
    ids: readonly string[],
    publicBaseUrl: string,
  ): Promise<Map<string, OrderListingSummary>> {
    if (ids.length === 0) return new Map();
    const unique = [...new Set(ids)];
    const [rows, covers] = await Promise.all([
      this.database.primary
        .select({ id: listings.id, title: listings.title })
        .from(listings)
        .where(inArray(listings.id, unique)),
      coverPhotosOf(this.database.primary, unique),
    ]);
    return new Map(
      rows.map((row) => {
        const thumb = covers.get(row.id)?.variants?.thumb;
        return [
          row.id,
          {
            id: row.id,
            title: row.title ?? '',
            thumbnailUrl: thumb === undefined ? null : publicMediaUrl(publicBaseUrl, thumb.key),
          },
        ];
      }),
    );
  }

  /** Display names of these users (null for deleted accounts or no profile). */
  async members(ids: readonly string[]): Promise<Map<string, OrderMember>> {
    if (ids.length === 0) return new Map();
    const rows = await this.database.primary
      .select({ id: users.id, status: users.status, displayName: profiles.displayName })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(inArray(users.id, [...new Set(ids)]));
    return new Map(
      rows.map((row) => [
        row.id,
        { id: row.id, displayName: row.status === 'deleted' ? null : row.displayName },
      ]),
    );
  }

  /** The seller's verified phone number (sent to Razorpay only, for the linked account). */
  async verifiedPhone(executor: Executor, userId: string): Promise<string | undefined> {
    const [row] = await executor
      .select({ phone: users.phone, verifiedAt: users.phoneVerifiedAt })
      .from(users)
      .where(eq(users.id, userId));
    return row?.phone !== null && row?.verifiedAt !== null ? (row?.phone ?? undefined) : undefined;
  }

  // ---- Support tickets -------------------------------------------------------------------------

  async insertTicket(tx: Tx, values: NewSupportTicketRow): Promise<SupportTicketRow> {
    const [row] = await tx.insert(supportTickets).values(values).returning();
    if (row === undefined) throw new Error('ticket insert returned no row');
    return row;
  }

  async findTicket(executor: Executor, id: string): Promise<SupportTicketRow | undefined> {
    const [row] = await executor.select().from(supportTickets).where(eq(supportTickets.id, id));
    return row;
  }

  async lockTicket(tx: Tx, id: string): Promise<SupportTicketRow | undefined> {
    const [row] = await tx
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, id))
      .for('update');
    return row;
  }

  /** The open ticket of an order, if any (locked). */
  async lockOpenTicketOfOrder(tx: Tx, orderId: string): Promise<SupportTicketRow | undefined> {
    const [row] = await tx
      .select()
      .from(supportTickets)
      .where(
        and(
          eq(supportTickets.orderId, orderId),
          inArray(supportTickets.status, [...OPEN_SUPPORT_TICKET_STATUSES]),
        ),
      )
      .for('update');
    return row;
  }

  async updateTicket(
    tx: Tx,
    id: string,
    values: Partial<
      Pick<SupportTicketRow, 'status' | 'resolutionNote' | 'resolvedBy' | 'resolvedAt'>
    >,
  ): Promise<SupportTicketRow> {
    const [row] = await tx
      .update(supportTickets)
      .set(values)
      .where(eq(supportTickets.id, id))
      .returning();
    if (row === undefined) throw new Error('ticket vanished');
    return row;
  }

  /** Each order's open ticket, else its newest one. */
  async latestTickets(orderIds: readonly string[]): Promise<Map<string, SupportTicketRow>> {
    if (orderIds.length === 0) return new Map();
    const rows = await this.database.primary
      .select()
      .from(supportTickets)
      .where(inArray(supportTickets.orderId, [...new Set(orderIds)]))
      .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id));
    const byOrder = new Map<string, SupportTicketRow>();
    for (const row of rows) {
      if (row.orderId === null) continue;
      const current = byOrder.get(row.orderId);
      const isOpen = (OPEN_SUPPORT_TICKET_STATUSES as readonly string[]).includes(row.status);
      if (current === undefined) byOrder.set(row.orderId, row);
      else if (
        isOpen &&
        !(OPEN_SUPPORT_TICKET_STATUSES as readonly string[]).includes(current.status)
      ) {
        byOrder.set(row.orderId, row);
      }
    }
    return byOrder;
  }

  /** Admin list: tickets (optionally of one status), newest first. */
  async ticketPage(
    status: SupportTicketStatus | undefined,
    after: TimeKeyset | null,
    limit: number,
  ): Promise<TimedRecord<SupportTicketRow>[]> {
    const conditions = [
      status === undefined ? undefined : eq(supportTickets.status, status),
      after === null ? undefined : afterKeyset(supportTickets.createdAt, supportTickets.id, after),
    ].filter((condition) => condition !== undefined);
    return this.database.primary
      .select({ row: supportTickets, createdAtExact: exactTimestamp(supportTickets.createdAt) })
      .from(supportTickets)
      .where(conditions.length === 0 ? undefined : and(...conditions))
      .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id))
      .limit(limit);
  }

  // ---- Payout accounts -------------------------------------------------------------------------

  async findPayoutAccount(
    executor: Executor,
    userId: string,
  ): Promise<SellerPayoutAccount | undefined> {
    const [row] = await executor
      .select()
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.userId, userId));
    return row;
  }

  async lockPayoutAccount(tx: Tx, userId: string): Promise<SellerPayoutAccount | undefined> {
    const [row] = await tx
      .select()
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.userId, userId))
      .for('update');
    return row;
  }

  async lockPayoutAccountByRazorpayId(
    tx: Tx,
    razorpayAccountId: string,
  ): Promise<SellerPayoutAccount | undefined> {
    const [row] = await tx
      .select()
      .from(sellerPayoutAccounts)
      .where(eq(sellerPayoutAccounts.razorpayAccountId, razorpayAccountId))
      .for('update');
    return row;
  }

  async insertPayoutAccount(
    executor: Executor,
    values: NewSellerPayoutAccount,
  ): Promise<SellerPayoutAccount> {
    const [row] = await executor.insert(sellerPayoutAccounts).values(values).returning();
    if (row === undefined) throw new Error('payout account insert returned no row');
    return row;
  }

  async updatePayoutAccount(
    executor: Executor,
    userId: string,
    values: Partial<
      Pick<
        SellerPayoutAccount,
        | 'razorpayAccountId'
        | 'razorpayStakeholderId'
        | 'razorpayProductId'
        | 'status'
        | 'requirements'
        | 'legalName'
        | 'email'
        | 'panLast4'
        | 'bankAccountLast4'
        | 'ifsc'
        | 'securePayEnabled'
      >
    >,
  ): Promise<SellerPayoutAccount> {
    const [row] = await executor
      .update(sellerPayoutAccounts)
      .set(values)
      .where(eq(sellerPayoutAccounts.userId, userId))
      .returning();
    if (row === undefined) throw new Error('payout account vanished');
    return row;
  }

  // ---- Payment log, webhooks, audit ------------------------------------------------------------

  /** Appends to `payment_events` (details must already be sanitised). */
  async logPaymentEvent(executor: Executor, values: NewPaymentEvent): Promise<void> {
    await executor.insert(paymentEvents).values(values);
  }

  /** Records a Razorpay delivery; false when it was handled before (a retry or duplicate). */
  async claimWebhookEvent(tx: Tx, eventId: string, eventType: string): Promise<boolean> {
    const inserted = await tx
      .insert(webhookEvents)
      .values({ provider: 'razorpay', eventId, eventType: eventType.slice(0, 200) })
      .onConflictDoNothing()
      .returning({ eventId: webhookEvents.eventId });
    return inserted.length > 0;
  }

  /** An admin action in the audit log. */
  async audit(
    tx: Tx,
    entry: {
      readonly action: string;
      readonly actorUserId: string;
      readonly entityType: string;
      readonly entityId: string;
      readonly meta: RequestMeta;
      readonly metadata: Record<string, unknown>;
    },
  ): Promise<void> {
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
