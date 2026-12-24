import type { OrderRow, SellerPayoutAccount, SupportTicketRow } from '@bholtav/db';
import {
  allowedOrderActions,
  listingSlug,
  NO_ORDER_REVIEW,
  type Order,
  type OrderReviewState,
  orderViewActions,
  type OrderRole,
  type PayoutAccount,
  type SupportTicket,
} from '@bholtav/validation';
import type { OrderListingSummary, OrderMember } from './orders.repository.js';

/*
 * Views of order rows (Step 17), built field by field for ONE member: role and allowed actions are
 * the viewer's own. Never in a view: payment IDs, payment instrument details, the seller's payout
 * details, phone numbers or the hidden minimum price.
 */

/** The viewer's side of the order, or undefined when they are not a member. */
export function orderRole(
  order: Pick<OrderRow, 'buyerId' | 'sellerId'>,
  userId: string,
): OrderRole | undefined {
  if (order.buyerId === userId) return 'buyer';
  if (order.sellerId === userId) return 'seller';
  return undefined;
}

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

export function toOrderView(
  row: OrderRow,
  role: OrderRole,
  context: {
    readonly listing: OrderListingSummary | undefined;
    readonly other: OrderMember | undefined;
    readonly ticket: SupportTicketRow | undefined;
    /** The viewer's review state (Step 18); left out for orders that cannot be rated. */
    readonly review?: OrderReviewState | undefined;
    readonly now: Date;
  },
): Order {
  const review = context.review ?? NO_ORDER_REVIEW;
  const title = context.listing?.title ?? '';
  const otherId = role === 'buyer' ? row.sellerId : row.buyerId;
  return {
    id: row.id,
    listingId: row.listingId,
    conversationId: row.conversationId,
    listing: {
      id: row.listingId,
      title,
      slug: listingSlug(title),
      thumbnailUrl: context.listing?.thumbnailUrl ?? null,
    },
    role,
    method: row.method,
    source: row.source,
    status: row.status,
    pricePaise: row.pricePaise,
    buyerFeePaise: row.buyerFeePaise,
    totalPaise: row.totalPaise,
    otherUser: { id: otherId, displayName: context.other?.displayName ?? null },
    paymentDeadlineAt: iso(row.paymentDeadlineAt),
    paidAt: iso(row.paidAt),
    handoverDeadlineAt: iso(row.handoverDeadlineAt),
    handedOverAt: iso(row.handedOverAt),
    releaseAt: iso(row.releaseAt),
    releasedAt: iso(row.releasedAt),
    buyerConfirmedAt: iso(row.buyerConfirmedAt),
    sellerMarkedCompletedAt: iso(row.sellerMarkedCompletedAt),
    buyerMarkedCompletedAt: iso(row.buyerMarkedCompletedAt),
    autoCompleteAt: iso(row.autoCompleteAt),
    meetupDeadlineAt: iso(row.meetupDeadlineAt),
    completedAt: iso(row.completedAt),
    refundedAt: iso(row.refundedAt),
    cancelledAt: iso(row.cancelledAt),
    cancelReason: row.cancelReason,
    refundStatus: row.refundStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    allowedActions: orderViewActions(allowedOrderActions(row, role, context.now), review.canReview),
    openTicket:
      context.ticket === undefined
        ? null
        : { id: context.ticket.id, kind: context.ticket.kind, status: context.ticket.status },
    review,
  };
}

/** The seller's own payout account: masked details only. */
export function toPayoutAccountView(row: SellerPayoutAccount): PayoutAccount {
  return {
    status: row.status,
    legalName: row.legalName,
    email: row.email,
    panLast4: row.panLast4,
    bankAccountLast4: row.bankAccountLast4,
    ifsc: row.ifsc,
    securePayEnabled: row.securePayEnabled,
    requirements: row.requirements ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A support ticket for moderators and admins. */
export function toSupportTicketView(row: SupportTicketRow): SupportTicket {
  return {
    id: row.id,
    orderId: row.orderId,
    openedBy: row.openedBy,
    kind: row.kind,
    reason: row.reason,
    description: row.description,
    status: row.status,
    resolutionNote: row.resolutionNote,
    resolvedBy: row.resolvedBy,
    resolvedAt: iso(row.resolvedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
