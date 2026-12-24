import type { PayoutAccountEventPayload } from '@bholtav/db';
import type { NotificationDispatcher } from './notification-dispatcher.service.js';
import type {
  NewCenterNotification,
  NotificationsRepository,
  PayoutAccountNoticeContext,
} from './notifications.repository.js';
import { PayoutNoticesService } from './payout-notices.service.js';

const USER = '0190a000-0000-7000-8000-000000000001';

function setup(current: PayoutAccountNoticeContext | undefined) {
  // The dispatcher writes each dedupe key once (as the database does).
  const seen = new Set<string>();
  const notify = vi.fn((rows: readonly NewCenterNotification[]) =>
    Promise.resolve(
      rows
        .filter((row) => !seen.has(row.dedupeKey) && seen.add(row.dedupeKey))
        .map((row, index) => ({
          id: `n${String(index)}`,
          userId: row.userId,
          content: row.content,
        })),
    ),
  );
  const repository = { payoutAccountNotice: vi.fn().mockResolvedValue(current) };
  const service = new PayoutNoticesService(
    repository as unknown as NotificationsRepository,
    { notify } as unknown as NotificationDispatcher,
  );
  return { service, notify, repository };
}

const change = (status: string, previousStatus: string | null): PayoutAccountEventPayload => ({
  userId: USER,
  status,
  previousStatus,
});

describe('PayoutNoticesService (Step 20)', () => {
  it('tells the seller once when the account is activated, even if the event is redelivered', async () => {
    const { service, notify } = setup({ status: 'activated', fields: [] });
    expect(await service.handle('event-1', change('activated', 'under_review'))).toBe(1);
    expect(await service.handle('event-1', change('activated', 'under_review'))).toBe(0);
    expect(notify).toHaveBeenNthCalledWith(1, [
      {
        userId: USER,
        content: { type: 'payout.activated', data: { status: 'activated', fields: [] } },
        dedupeKey: `event-1:${USER}:payout.activated`,
      },
    ]);
  });

  it('lists the field names Razorpay asks about for needs_clarification', async () => {
    const { service, notify } = setup({
      status: 'needs_clarification',
      fields: ['bank_account', 'pan', 'bank_account'],
    });
    expect(await service.handle('event-2', change('needs_clarification', 'under_review'))).toBe(1);
    expect(notify.mock.calls[0]?.[0][0]?.content).toEqual({
      type: 'payout.needs_clarification',
      data: { status: 'needs_clarification', fields: ['bank_account', 'pan'] },
    });
  });

  it('ignores events without a status change, other statuses and stale events', async () => {
    const same = setup({ status: 'activated', fields: [] });
    expect(await same.service.handle('event-3', change('activated', 'activated'))).toBe(0);
    expect(same.repository.payoutAccountNotice).not.toHaveBeenCalled();

    const other = setup({ status: 'under_review', fields: [] });
    expect(await other.service.handle('event-4', change('under_review', 'created'))).toBe(0);

    // Activated, then suspended before the job ran: the later event tells the seller.
    const stale = setup({ status: 'suspended', fields: [] });
    expect(await stale.service.handle('event-5', change('activated', 'under_review'))).toBe(0);
    expect(stale.notify).not.toHaveBeenCalled();
  });
});
