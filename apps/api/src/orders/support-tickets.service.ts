import { Injectable } from '@nestjs/common';
import { OrderOutboxEvent } from '@bholtav/db';
import {
  OPEN_SUPPORT_TICKET_STATUSES,
  OrderErrorCode,
  orderTransition,
  type ResolveTicketRequest,
  type SupportTicket,
  type SupportTicketsPage,
  type SupportTicketsQuery,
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
 * Support tickets for moderators and admins (Step 17 API; the admin panel UI is Step 20):
 * disputes of Secure Pay orders are resolved with a full refund (fee included) or a release of the
 * escrow to the seller. Every resolution is in the audit log.
 * TODO(Step 20): outcomes for `meetup_problem` tickets (the state machine has none yet).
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
        const action = input.outcome === 'refund' ? 'resolve_refund' : 'resolve_release';
        const result = orderTransition(locked.order, action, 'admin', locked.now, locked.settings);
        if (!result.ok) throw orderError(result.code);

        if (input.outcome === 'refund') {
          await this.payments.refundOrder(tx, effects, locked, result.transition, 'admin');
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
          status: input.outcome === 'refund' ? 'resolved_refund' : 'resolved_release',
          resolutionNote: input.note,
          resolvedBy: adminId,
          resolvedAt: locked.now,
        });
        await this.lifecycle.orders.audit(tx, {
          action: 'admin.support_ticket_resolved',
          actorUserId: adminId,
          entityType: 'support_ticket',
          entityId: ticket.id,
          meta,
          metadata: { orderId: locked.order.id, outcome: input.outcome },
        });
        return toSupportTicketView(resolved);
      },
    });
    return value;
  }
}
