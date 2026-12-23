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
});
