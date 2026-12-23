// @vitest-environment jsdom
import type { ChatOffer } from '@bholtav/validation';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import {
  ASKING_PAISE,
  makeChatOffer,
  makeNegotiation,
  makeSettings,
  NEGOTIATION_ID,
} from '@/test-utils/offers';
import { renderWithProviders } from '@/test-utils/render';
import { OfferCard } from './OfferCard';
import { OfferCardContext, type OfferCardContextValue } from './OfferCardContext';

function api(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

function renderCard(
  offer: ChatOffer,
  context: Partial<OfferCardContextValue> | null,
  fetch = api().fetch,
) {
  const value: OfferCardContextValue | null =
    context === null
      ? null
      : {
          role: 'buyer',
          askingPaise: ASKING_PAISE,
          dealAccepted: false,
          settings: makeSettings(),
          onNegotiation: vi.fn(),
          onStale: vi.fn(),
          ...context,
        };
  const result = renderWithProviders(
    <OfferCardContext.Provider value={value}>
      <OfferCard offer={offer} />
    </OfferCardContext.Provider>,
    { fetch },
  );
  return { ...result, value };
}

function actionNames(): string[] {
  const group = screen.queryByRole('group', { name: 'Reply to this offer' });
  if (group === null) return [];
  return within(group)
    .getAllByRole('button')
    .map((button) => button.textContent);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OfferCard', () => {
  it('shows the range, round, status and time left, without buttons outside a chat', () => {
    renderCard(makeChatOffer({ message: 'Can pick up today' }), null);
    expect(screen.getByText('Offer: ₹30,000 – ₹32,000')).toBeTruthy();
    expect(screen.getByText('Round 1 of 3')).toBeTruthy();
    expect(screen.getByText('Note: Can pick up today')).toBeTruthy();
    expect(screen.getByText('Waiting for a reply')).toBeTruthy();
    expect(screen.getByText(/^Expires in /)).toBeTruthy();
    expect(actionNames()).toEqual([]);
  });

  it('shows only the actions the API allows, labelled for the role', () => {
    renderCard(makeChatOffer({ allowedActions: ['accept', 'counter', 'decline'] }), {
      role: 'seller',
    });
    expect(actionNames()).toEqual(['Accept', 'Counter', 'Decline']);
    cleanup();
    renderCard(
      makeChatOffer({
        kind: 'seller_counter',
        minPaise: null,
        maxPaise: null,
        pricePaise: 3_400_000,
        allowedActions: ['accept', 'counter', 'withdraw'],
      }),
      { role: 'buyer' },
    );
    expect(actionNames()).toEqual(['Accept at ₹34,000', 'Counter back', 'Withdraw']);
    cleanup();
    renderCard(makeChatOffer({ allowedActions: [] }), { role: 'seller' });
    expect(actionNames()).toEqual([]);
  });

  it('marks backup offers and hides actions on closed offers', () => {
    renderCard(makeChatOffer({ isBackup: true, allowedActions: ['counter', 'decline'] }), {
      role: 'seller',
    });
    expect(screen.getByText('Backup offer')).toBeTruthy();
    expect(actionNames()).toEqual(['Counter', 'Decline']);
    cleanup();
    renderCard(
      makeChatOffer({ status: 'superseded', allowedActions: ['withdraw'], expiresAt: null }),
      { role: 'buyer' },
    );
    expect(screen.getByText('Replaced')).toBeTruthy();
    expect(actionNames()).toEqual([]);
  });

  it('disables the buttons once the deadline has passed here', () => {
    renderCard(
      makeChatOffer({ expiresAt: '2020-01-01T00:00:00.000Z', allowedActions: ['withdraw'] }),
      { role: 'buyer' },
    );
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Withdraw' }).disabled).toBe(true);
  });

  it('withdraws after confirming and passes on the new negotiation', async () => {
    const withdrawn = makeNegotiation({ status: 'withdrawn', allowedActions: [], expiresAt: null });
    const fake = api({
      [`POST /v1/negotiations/${NEGOTIATION_ID}/withdraw`]: () => Response.json(withdrawn),
    });
    const { value } = renderCard(
      makeChatOffer({ allowedActions: ['withdraw'] }),
      { role: 'buyer' },
      fake.fetch,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    const confirm = screen.getByRole('alertdialog', { name: 'Withdraw your offer?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => {
      expect(value?.onNegotiation).toHaveBeenCalledWith(withdrawn);
    });
    const call = fake.callsTo('POST', `/v1/negotiations/${NEGOTIATION_ID}/withdraw`)[0];
    expect(call?.headers.get('Idempotency-Key')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('lets the seller counter with one price above the buyer maximum', async () => {
    const fake = api({
      [`POST /v1/negotiations/${NEGOTIATION_ID}/counter`]: () =>
        Response.json(makeNegotiation({ role: 'seller', status: 'awaiting_buyer' })),
    });
    renderCard(
      makeChatOffer({ allowedActions: ['accept', 'counter', 'decline'] }),
      { role: 'seller' },
      fake.fetch,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Counter' }));
    const dialog = screen.getByRole('dialog', { name: 'Counter with your price' });
    expect(within(dialog).getByText('More than ₹32,000 and at most ₹35,000')).toBeTruthy();
    const price = within(dialog).getByLabelText('Your price');
    fireEvent.change(price, { target: { value: '32000' } });
    expect(
      within(dialog).getByText(
        "Your counter must be more than the buyer's highest price and at most your asking price.",
      ),
    ).toBeTruthy();
    fireEvent.change(price, { target: { value: '34000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send counter' }));
    await waitFor(() => {
      expect(fake.callsTo('POST', `/v1/negotiations/${NEGOTIATION_ID}/counter`)[0]?.body).toEqual({
        pricePaise: 3_400_000,
      });
    });
  });
});
