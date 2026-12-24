// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { makeOrder, ORDER_ID } from '@/test-utils/orders';
import { renderWithProviders } from '@/test-utils/render';
import { OrderScreen } from './OrderScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

const ORDER = `/v1/orders/${ORDER_ID}`;

function orderApi(order = makeOrder(), routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    [`GET ${ORDER}`]: () => Response.json(order),
    ...routes,
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OrderScreen', () => {
  it('shows only the allowed actions and confirms "Confirm received" before sending it', async () => {
    const api = orderApi(makeOrder(), {
      [`POST ${ORDER}/confirm-received`]: () =>
        Response.json(
          makeOrder({
            buyerConfirmedAt: '2099-12-24T13:00:00.000Z',
            releaseAt: '2099-12-24T13:00:00.000Z',
            allowedActions: [],
          }),
        ),
    });
    renderWithProviders(<OrderScreen orderId={ORDER_ID} />, { fetch: api.fetch });

    const group = await screen.findByRole('group', { name: 'What you can do' });
    const names = within(group)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names).toEqual(['Confirm received', 'Report a problem']);
    // The buyer sees the fee and the total; never "Mark as handed over" or "Cancel order".
    expect(screen.getByText('₹35,700')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as handed over' })).toBeNull();

    fireEvent.click(within(group).getByRole('button', { name: 'Confirm received' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Confirm you received the item?',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm received' }));

    expect(await screen.findByText('Order updated.')).toBeTruthy();
    const [call] = api.callsTo('POST', `${ORDER}/confirm-received`);
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: 'What you can do' })).toBeNull();
    });
  });

  it('shows the seller the price they receive and their hand-over action', async () => {
    const api = orderApi(
      makeOrder({
        role: 'seller',
        handedOverAt: null,
        releaseAt: null,
        otherUser: { id: '0193b3a0-7c1e-7d2a-9f00-00000000b009', displayName: 'Ravi' },
        allowedActions: ['mark_handed_over'],
      }),
    );
    renderWithProviders(<OrderScreen orderId={ORDER_ID} />, { fetch: api.fetch });

    const group = await screen.findByRole('group', { name: 'What you can do' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Mark as handed over']);
    expect(screen.getByText('You receive')).toBeTruthy();
    expect(screen.queryByText('Buyer protection')).toBeNull();
    expect(screen.getByText('Buyer: Ravi')).toBeTruthy();
  });

  it('rates a completed order once, then shows the review as hidden until both rate', async () => {
    const deadline = '2099-12-31T10:00:00.000Z';
    const completed = makeOrder({
      method: 'meet_in_person',
      status: 'completed',
      completedAt: '2099-12-17T10:00:00.000Z',
      allowedActions: ['review'],
      review: { canReview: true, deadline, mine: null, theirs: null, waitingForOther: false },
    });
    const mine = {
      id: '0193b3a0-7c1e-7d2a-9f00-00000000c701',
      rating: 4,
      comment: 'Smooth deal, item as described.',
      reviewerRole: 'buyer' as const,
      reviewer: {
        id: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e5f',
        displayName: 'Meera',
        avatarUrl: null,
      },
      createdAt: '2099-12-18T10:00:00.000Z',
    };
    let current = completed;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      [`GET ${ORDER}`]: () => Response.json(current),
      [`POST ${ORDER}/review`]: () => {
        current = makeOrder({
          ...completed,
          allowedActions: [],
          review: { canReview: false, deadline, mine, theirs: null, waitingForOther: true },
        });
        return Response.json(mine, { status: 201 });
      },
    });
    renderWithProviders(<OrderScreen orderId={ORDER_ID} />, { fetch: api.fetch });

    const section = await screen.findByRole('region', { name: 'Rate your deal with Asha' });
    const form = within(section);
    expect(form.getByText('Rate by 31 Dec 2099')).toBeTruthy();

    // No stars chosen yet.
    fireEvent.click(form.getByRole('button', { name: 'Send review' }));
    expect(await form.findByText('Choose 1 to 5 stars.')).toBeTruthy();

    // Comments are public: contact details are refused before sending.
    fireEvent.click(form.getByRole('radio', { name: '4 out of 5 stars: Good' }));
    const comment = form.getByRole('textbox', { name: 'Comment (optional)' });
    fireEvent.change(comment, { target: { value: 'Call me on 9876543210' } });
    fireEvent.click(form.getByRole('button', { name: 'Send review' }));
    expect(
      await form.findByText(
        'Reviews are public. Please remove phone numbers, UPI IDs and email addresses.',
      ),
    ).toBeTruthy();
    expect(api.callsTo('POST', `${ORDER}/review`)).toHaveLength(0);

    fireEvent.change(comment, { target: { value: '  Smooth deal, item as described. ' } });
    fireEvent.click(form.getByRole('button', { name: 'Send review' }));

    expect(await screen.findByText('Review sent')).toBeTruthy();
    const [call] = api.callsTo('POST', `${ORDER}/review`);
    expect(call?.body).toEqual({ rating: 4, comment: 'Smooth deal, item as described.' });
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(
      await screen.findByText(
        'Thanks! Your review stays hidden until Asha also rates, or until 31 Dec 2099.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Your review')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  });
});
