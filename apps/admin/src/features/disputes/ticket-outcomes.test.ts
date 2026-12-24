import { describe, expect, it } from 'vitest';
import { isTicketOpen, outcomeActions } from './ticket-outcomes';

describe('outcomeActions', () => {
  it('offers refund and release for a Secure Pay dispute', () => {
    const actions = outcomeActions('order_dispute', ['refund', 'release']);
    expect(actions.map((action) => action.outcome)).toEqual(['refund', 'release']);
  });

  it('offers complete and cancel for a meetup problem, never a refund', () => {
    const actions = outcomeActions('meetup_problem', ['refund', 'release', 'complete', 'cancel']);
    expect(actions.map((action) => action.outcome)).toEqual(['complete', 'cancel']);
  });

  it('offers nothing once the API allows no outcome (resolved ticket)', () => {
    expect(outcomeActions('order_dispute', [])).toEqual([]);
  });

  it('marks the money-losing outcomes as dangerous', () => {
    const byOutcome = new Map(
      outcomeActions('order_dispute', ['refund', 'release']).map((a) => [a.outcome, a.danger]),
    );
    expect(byOutcome.get('refund')).toBe(true);
    expect(byOutcome.get('release')).toBe(false);
  });
});

describe('isTicketOpen', () => {
  it('treats open and in_review as open', () => {
    expect(isTicketOpen('open')).toBe(true);
    expect(isTicketOpen('in_review')).toBe(true);
    expect(isTicketOpen('resolved_cancel')).toBe(false);
  });
});
