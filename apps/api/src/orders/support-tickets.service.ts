import { Injectable } from '@nestjs/common';
import { asc, eq, messages, OrderOutboxEvent, paymentEvents, sql } from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  type AdminSupportTicketDetail,
  DEFAULT_MARKETPLACE_SETTINGS,
  isTicketOutcomeAllowed,
  OPEN_SUPPORT_TICKET_STATUSES,
  OrderErrorCode,
  orderTransition,
  type ResolveTicketRequest,
  type SupportTicket,
  type SupportTicketsPage,
  type SupportTicketsQuery,
  TICKET_OUTCOME_EFFECTS,
  TICKET_OUTCOMES_BY_KIND,
  ValidationMessage,
} from '@bholtav/validation';
import type { RequestMeta } from '../auth/auth.types.js';
import { timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { orderError } from './orders.errors.js';
import { toSupportTicketView } from './orders.view.js';

/**
 * Support tickets for moderators and admins (Step 17 API, admin panel Step 20): disputes of Secure
 * Pay orders are resolved with a full refund (fee included) or a release of the escrow to the
 * seller; meetup problems (Step 20) with `complete` (the order completes, the listing is sold) or
 * `cancel` (the order is cancelled, the listing is on sale again). Every resolution is in the
 * audit log, in its transaction.
 */
@Injectable()
export class SupportTicketsService {
  constructor(
    private readonly lifecycle: OrderLifecycle,
    private readonly payments: OrderPaymentsService,
  ) {}

  async list(query: SupportTicketsQuery): Promise<SupportTicketsPage> {
    let after = null;
    if (query.cursor !== undefined) {
      after = timeKeysetCursor.decode(query.cursor);
      if (after === null) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
    }
    const records = await this.lifecycle.orders.ticketPage(query.status, after, query.limit + 1);
    const page = records.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((record) => toSupportTicketView(record.row)),
      nextCursor:
        records.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.row.id })
          : null,
    };
  }

  /** One ticket with its order, both members, the chat size and the payment trail. */
  async get(ticketId: string): Promise<AdminSupportTicketDetail> {
    const orders = this.lifecycle.orders;
    const ticket = await orders.findTicket(orders.primary, ticketId);
    if (ticket === undefined) throw orderError(OrderErrorCode.SupportTicketNotFound);
    const order =
      ticket.orderId === null ? undefined : await orders.findOrder(orders.primary, ticket.orderId);
    const [members, listingTitle, messagesCount, events] = await Promise.all([
      orders.members(order === undefined ? [] : [order.buyerId, order.sellerId]),
      order === undefined
        ? Promise.resolve(null)
        : orders.primary
            .execute<{ title: string | null }>(
              sql`SELECT title FROM listings WHERE id = ${order.listingId}`,
            )
            .then((result) => result.rows[0]?.title ?? null),
      order === undefined
        ? Promise.resolve(0)
        : orders.primary
            .select({ value: sql<number>`count(*)::int` })
            .from(messages)
            .where(eq(messages.conversationId, order.conversationId))
            .then((rows) => rows[0]?.value ?? 0),
      order === undefined
        ? Promise.resolve([])
        : orders.primary
            .select({
              id: paymentEvents.id,
              kind: paymentEvents.kind,
              status: paymentEvents.status,
              amountPaise: paymentEvents.amountPaise,
              errorCode: paymentEvents.errorCode,
              createdAt: paymentEvents.createdAt,
            })
            .from(paymentEvents)
            .where(eq(paymentEvents.orderId, order.id))
            .orderBy(asc(paymentEvents.createdAt), asc(paymentEvents.id)),
    ]);
    const open = (OPEN_SUPPORT_TICKET_STATUSES as readonly string[]).includes(ticket.status);
    const allowedOutcomes =
      !open || order === undefined
        ? []
        : TICKET_OUTCOMES_BY_KIND[ticket.kind].filter(
            (outcome) =>
              // Only whether the action is allowed is asked: the settings set no deadline here.
              orderTransition(
                order,
                TICKET_OUTCOME_EFFECTS[outcome].event,
                'admin',
                new Date(),
                DEFAULT_MARKETPLACE_SETTINGS,
              ).ok,
          );
    const member = (id: string | undefined) =>
      id === undefined ? null : (members.get(id) ?? { id, displayName: null });
    return {
      ...toSupportTicketView(ticket),
      order:
        order === undefined
          ? null
          : {
              id: order.id,
              status: order.status,
              method: order.method,
              pricePaise: order.pricePaise,
              buyerFeePaise: order.buyerFeePaise,
              totalPaise: order.totalPaise,
              refundStatus: order.refundStatus,
              createdAt: order.createdAt.toISOString(),
              paidAt: order.paidAt?.toISOString() ?? null,
              handedOverAt: order.handedOverAt?.toISOString() ?? null,
              completedAt: order.completedAt?.toISOString() ?? null,
              cancelledAt: order.cancelledAt?.toISOString() ?? null,
              refundedAt: order.refundedAt?.toISOString() ?? null,
              listing: { id: order.listingId, title: listingTitle },
            },
      buyer: member(order?.buyerId),
      seller: member(order?.sellerId),
      messagesCount,
      paymentEvents: events.map((event) => ({
        id: event.id,
        kind: event.kind,
        status: event.status,
        amountPaise: event.amountPaise,
        errorCode: event.errorCode,
        createdAt: event.createdAt.toISOString(),
      })),
      allowedOutcomes,
    };
  }

  /**
   * Resolves an open dispute: `refund` (full refund incl. the fee, Route transfer reversed; the
   * order is `refunded`, refund status from Razorpay) or `release` (the held transfer is released;
   * `completed`). Razorpay is called before the commit: if it fails nothing changes (502).
   */
  async resolve(
    adminId: string,
    ticketId: string,
    input: ResolveTicketRequest,
    meta: RequestMeta,
  ): Promise<SupportTicket> {
    const { value } = await this.lifecycle.run<SupportTicket>({
      userId: adminId,
      requireActiveUser: true,
      work: async (tx, effects) => {
        const found = await this.lifecycle.orders.findTicket(tx, ticketId);
        if (found === undefined) throw orderError(OrderErrorCode.SupportTicketNotFound);
        if (found.orderId === null) throw orderError(OrderErrorCode.InvalidState);
        // Lock order: listing → reservation → order → ticket.
        const locked = await this.lifecycle.lock(tx, found.orderId);
        const ticket = await this.lifecycle.orders.lockTicket(tx, ticketId);
        if (
          ticket === undefined ||
          !(OPEN_SUPPORT_TICKET_STATUSES as readonly string[]).includes(ticket.status)
        ) {
          throw orderError(OrderErrorCode.InvalidState);
        }
        // Each kind of ticket has its own outcomes (disputes: refund / release; meetup problems:
        // complete / cancel).
        if (!isTicketOutcomeAllowed(ticket.kind, input.outcome)) {
          throw orderError(OrderErrorCode.InvalidState);
        }
        const outcome = TICKET_OUTCOME_EFFECTS[input.outcome];
        const result = orderTransition(
          locked.order,
          outcome.event,
          'admin',
          locked.now,
          locked.settings,
        );
        if (!result.ok) throw orderError(result.code);

        if (input.outcome === 'refund') {
          await this.payments.refundOrder(tx, effects, locked, result.transition, 'admin');
        } else if (input.outcome === 'complete') {
          // Meetup problem, the deal happened: completed, the listing sold.
          const completed = await this.lifecycle.apply(
            tx,
            effects,
            locked,
            result.transition,
            'admin',
          );
          await this.lifecycle.event(tx, OrderOutboxEvent.Completed, completed, 'admin');
          this.lifecycle.notice(effects, completed, 'order.completed');
        } else if (input.outcome === 'cancel') {
          // Meetup problem, no deal: cancelled (`support`), the listing on sale again.
          const cancelled = await this.lifecycle.apply(
            tx,
            effects,
            locked,
            result.transition,
            'admin',
          );
          await this.lifecycle.event(tx, OrderOutboxEvent.Cancelled, cancelled, 'admin');
          this.lifecycle.notice(effects, cancelled, 'order.cancelled');
        } else {
          const transfer = await this.payments.releaseTransfer(locked.order);
          const completed = await this.lifecycle.apply(
            tx,
            effects,
            locked,
            result.transition,
            'admin',
            {
              razorpayTransferId: transfer.id,
            },
          );
          await this.lifecycle.logPayment(tx, {
            orderId: completed.id,
            userId: completed.sellerId,
            kind: 'transfer_released',
            razorpayPaymentId: completed.razorpayPaymentId,
            razorpayTransferId: transfer.id,
            amountPaise: completed.pricePaise,
            details: { by: 'admin' },
          });
          await this.lifecycle.event(tx, OrderOutboxEvent.Completed, completed, 'admin');
          this.lifecycle.notice(effects, completed, 'order.completed');
        }

        const resolved = await this.lifecycle.orders.updateTicket(tx, ticket.id, {
          status: outcome.status,
          resolutionNote: input.note,
          resolvedBy: adminId,
          resolvedAt: locked.now,
        });
        await this.lifecycle.orders.audit(tx, {
          action: ADMIN_AUDIT_ACTIONS.TicketResolved,
          actorUserId: adminId,
          entityType: 'support_ticket',
          entityId: ticket.id,
          meta,
          metadata: { orderId: locked.order.id, kind: ticket.kind, outcome: input.outcome },
        });
        return toSupportTicketView(resolved);
      },
    });
    return value;
  }
}
