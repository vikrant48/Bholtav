import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { CheckoutSession, Order, Review } from '@bholtav/validation';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import type { OpenPayPage } from '@/lib/orders/pay';
import { fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { ORDER_ID, order } from '@/test-utils/order-fixtures';
import { uuid } from '@/test-utils/sell-fixtures';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { OrderScreen } from './order-screen';

const SITE_URL = 'https://bholtav.test';
const TOKEN = 'a'.repeat(43);

async function renderOrder(options: {
  orders: Order[];
  routes?: Record<string, FakeRoute>;
  openPayPage?: OpenPayPage;
  autoPay?: boolean;
}) {
  let reads = 0;
  const api = fakeApi({
    [`GET /v1/orders/${ORDER_ID}`]: () => {
      const current = options.orders[Math.min(reads, options.orders.length - 1)];
      reads += 1;
      return Response.json(current);
    },
    ...options.routes,
  });
  const services = createTestServices({
    fetch: api.fetch,
    ...(options.openPayPage === undefined
      ? {}
      : { checkout: { siteUrl: SITE_URL, scheme: 'bholtav', openPayPage: options.openPayPage } }),
  });
  await services.manager.setSession(testSession());
  let keyCount = 0;
  await renderApp(
    <OrderScreen
      orderId={ORDER_ID}
      autoPay={options.autoPay ?? false}
      onBack={jest.fn<() => void>()}
      onOpenChat={jest.fn<(conversationId: string) => void>()}
      onOpenListing={jest.fn<(listing: { id: string; title: string }) => void>()}
      newKey={() => {
        keyCount += 1;
        return `order-key-${String(keyCount)}`;
      }}
    />,
    { services },
  );
  return { api };
}

describe('OrderScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows only the actions the server allows and confirms before sending one', async () => {
    const seller = order({ role: 'seller', allowedActions: ['mark_handed_over'] });
    const handedOver = order({
      role: 'seller',
      handedOverAt: '2026-12-20T10:00:00.000Z',
      releaseAt: '2099-01-01T00:00:00.000Z',
      allowedActions: [],
    });
    const { api } = await renderOrder({
      orders: [seller],
      routes: {
        [`POST /v1/orders/${ORDER_ID}/handed-over`]: () => Response.json(handedOver),
      },
    });
    const button = await screen.findByRole('button', { name: 'Mark as handed over' });
    expect(screen.queryByRole('button', { name: 'Confirm received' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
    // The seller sees what they receive, never the buyer's fee.
    expect(screen.getByText('You receive')).toBeTruthy();
    expect(screen.queryByText('Buyer protection')).toBeNull();

    const alert = jest.spyOn(Alert, 'alert');
    await fireEvent.press(button);
    const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
    await act(() => {
      buttons.find((candidate) => candidate.text === 'Mark as handed over')?.onPress?.();
    });
    await waitFor(() => {
      expect(api.calls(`POST /v1/orders/${ORDER_ID}/handed-over`)).toHaveLength(1);
    });
    expect(await screen.findByText(/Money is released to the seller in/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as handed over' })).toBeNull();
  });

  it('pays on the checkout page and shows the paid order when the buyer comes back', async () => {
    const unpaid = order({
      status: 'awaiting_payment',
      paidAt: null,
      handoverDeadlineAt: null,
      allowedActions: ['pay', 'cancel'],
    });
    const session: CheckoutSession = {
      token: TOKEN,
      expiresAt: '2099-01-01T00:00:00.000Z',
      url: `/pay/${ORDER_ID}?token=${TOKEN}`,
    };
    const openPayPage = jest.fn<OpenPayPage>(() => Promise.resolve('returned'));
    const { api } = await renderOrder({
      orders: [unpaid, order()],
      openPayPage,
      routes: {
        [`POST /v1/orders/${ORDER_ID}/checkout-session`]: () => Response.json(session),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Pay ₹35,700' }));
    await waitFor(() => {
      expect(openPayPage).toHaveBeenCalledWith(
        `${SITE_URL}/pay/${ORDER_ID}?token=${TOKEN}&return=app`,
        `bholtav://orders/${ORDER_ID}`,
      );
    });
    expect(api.calls(`POST /v1/orders/${ORDER_ID}/checkout-session`)).toHaveLength(1);
    expect(await screen.findByText('Paid – money held')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Report a problem' })).toBeTruthy();
  });

  it('checks the problem report before sending it', async () => {
    const { api } = await renderOrder({ orders: [order()] });
    await fireEvent.press(await screen.findByRole('button', { name: 'Report a problem' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Send to support' }));
    expect(api.calls(`POST /v1/orders/${ORDER_ID}/dispute`)).toHaveLength(0);
    expect(screen.getByTestId('ticket-sheet')).toBeTruthy();
  });

  describe('reviews (double-blind)', () => {
    const DEADLINE = '2099-01-01T00:00:00.000Z';
    const completed = order({
      method: 'meet_in_person',
      status: 'completed',
      completedAt: '2026-12-20T10:00:00.000Z',
      allowedActions: ['review'],
      review: {
        canReview: true,
        deadline: DEADLINE,
        mine: null,
        theirs: null,
        waitingForOther: false,
      },
    });
    const mine: Review = {
      id: uuid(1800),
      rating: 4,
      comment: 'Smooth deal, phone as described.',
      reviewerRole: 'buyer',
      reviewer: { id: uuid(1801), displayName: 'Asha', avatarUrl: null },
      createdAt: '2026-12-21T10:00:00.000Z',
    };
    const reviewed = order({
      ...completed,
      allowedActions: [],
      review: { canReview: false, deadline: DEADLINE, mine, theirs: null, waitingForOther: true },
    });

    it('checks the review, sends it once and keeps it hidden until both rate', async () => {
      const { api } = await renderOrder({
        orders: [completed, reviewed],
        routes: {
          [`POST /v1/orders/${ORDER_ID}/review`]: () => Response.json(mine, { status: 201 }),
        },
      });
      expect(await screen.findByText('Rate your deal with Ravi')).toBeTruthy();
      expect(screen.getByText(/Your review stays hidden until Ravi also rates/)).toBeTruthy();

      // No star chosen yet.
      await fireEvent.press(screen.getByRole('button', { name: 'Send review' }));
      expect(screen.getByText('Choose 1 to 5 stars.')).toBeTruthy();

      // Comments are public: contact details are refused before sending.
      await fireEvent.press(screen.getByTestId('review-star-4'));
      await fireEvent.changeText(screen.getByTestId('review-comment'), 'Call me on 9876543210');
      await fireEvent.press(screen.getByRole('button', { name: 'Send review' }));
      expect(
        screen.getByText(
          'Reviews are public. Please remove phone numbers, UPI IDs and email addresses.',
        ),
      ).toBeTruthy();
      expect(api.calls(`POST /v1/orders/${ORDER_ID}/review`)).toHaveLength(0);

      await fireEvent.changeText(screen.getByTestId('review-comment'), `  ${mine.comment ?? ''} `);
      await fireEvent.press(screen.getByRole('button', { name: 'Send review' }));
      await waitFor(() => {
        expect(api.calls(`POST /v1/orders/${ORDER_ID}/review`)).toHaveLength(1);
      });
      expect(api.calls(`POST /v1/orders/${ORDER_ID}/review`)[0]?.body).toEqual({
        rating: 4,
        comment: mine.comment,
      });
      expect(await screen.findByText('Your review')).toBeTruthy();
      expect(screen.getByText(/stays hidden until Ravi also rates, or until/)).toBeTruthy();
      expect(screen.queryByTestId('review-form')).toBeNull();
    });

    it("shows the other side's review once it is visible", async () => {
      const theirs: Review = {
        ...mine,
        id: uuid(1802),
        rating: 5,
        comment: 'Great buyer, on time.',
        reviewerRole: 'seller',
        reviewer: { id: uuid(900), displayName: 'Ravi', avatarUrl: null },
      };
      await renderOrder({
        orders: [
          order({
            ...reviewed,
            review: { canReview: false, deadline: DEADLINE, mine, theirs, waitingForOther: false },
          }),
        ],
      });
      expect(await screen.findByText('Review from Ravi')).toBeTruthy();
      expect(screen.getByText('Great buyer, on time.')).toBeTruthy();
      expect(screen.getByLabelText('Rated 5 out of 5')).toBeTruthy();
      expect(screen.queryByText(/stays hidden/)).toBeNull();
    });
  });
});
