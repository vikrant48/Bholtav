import {
  isTicketOutcomeAllowed,
  OPEN_SUPPORT_TICKET_STATUSES,
  TICKET_OUTCOMES_BY_KIND,
  type SupportTicketKind,
  type SupportTicketStatus,
  type TicketOutcome,
} from '@bholtav/validation';

/** How the panel presents one resolution outcome. */
export interface OutcomeAction {
  readonly outcome: TicketOutcome;
  readonly label: string;
  /** What happens, shown in the confirmation. */
  readonly effect: string;
  readonly danger: boolean;
}

const OUTCOME_TEXT: Readonly<Record<TicketOutcome, Omit<OutcomeAction, 'outcome'>>> = {
  refund: {
    label: 'Refund buyer',
    effect: 'The buyer gets a full refund (buyer protection fee included). The seller is not paid.',
    danger: true,
  },
  release: {
    label: 'Release to seller',
    effect: 'The money held in escrow is paid to the seller. The order completes.',
    danger: false,
  },
  complete: {
    label: 'Complete order',
    effect: 'The meet-in-person order is completed and the listing is marked sold.',
    danger: false,
  },
  cancel: {
    label: 'Cancel order',
    effect: 'The meet-in-person order is cancelled and the listing becomes active again.',
    danger: true,
  },
};

export const TICKET_KIND_LABELS: Readonly<Record<SupportTicketKind, string>> = {
  order_dispute: 'Secure Pay dispute',
  meetup_problem: 'Meetup problem',
};

export const TICKET_STATUS_LABELS: Readonly<Record<SupportTicketStatus, string>> = {
  open: 'Open',
  in_review: 'In review',
  resolved_refund: 'Refunded',
  resolved_release: 'Released',
  resolved_complete: 'Completed',
  resolved_cancel: 'Cancelled',
  closed: 'Closed',
};

export function isTicketOpen(status: SupportTicketStatus): boolean {
  return (OPEN_SUPPORT_TICKET_STATUSES as readonly SupportTicketStatus[]).includes(status);
}

/**
 * The resolve buttons of a ticket: the outcomes of its kind (`TICKET_OUTCOMES_BY_KIND`), limited to
 * the ones the API says fit right now (`allowedOutcomes`, empty once resolved). A refund is never
 * offered for a meetup problem and complete/cancel never for a Secure Pay dispute.
 */
export function outcomeActions(
  kind: SupportTicketKind,
  allowedOutcomes: readonly TicketOutcome[],
): OutcomeAction[] {
  return TICKET_OUTCOMES_BY_KIND[kind]
    .filter((outcome) => isTicketOutcomeAllowed(kind, outcome) && allowedOutcomes.includes(outcome))
    .map((outcome) => ({ outcome, ...OUTCOME_TEXT[outcome] }));
}
