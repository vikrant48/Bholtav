// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { mediaId, makeSummary } from '@/test-utils/listings';
import { makeNegotiation } from '@/test-utils/offers';
import { renderWithProviders } from '@/test-utils/render';
import { MyListingsScreen } from './MyListingsScreen';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/my-listings',
}));

type Handler = (request: Request) => Response | Promise<Response>;

const NOW = new Date('2026-12-20T12:00:00.000Z');
const ACTIVE_ID = mediaId(0xa01);
const DRAFT_ID = mediaId(0xa02);

function setup(list: Handler, extra: Record<string, Handler> = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    'GET /v1/me/listings': list,
    ...extra,
  });
}

function queryOf(request: Request): URLSearchParams {
  return new URL(request.url).searchParams;
}

beforeEach(() => {
  router.replace.mockReset();
});

afterEach(cleanup);

describe('MyListingsScreen', () => {
  it('loads the tab, shows the cards and switches tabs through the URL', async () => {
    const queries: URLSearchParams[] = [];
    const api = setup((request) => {
      queries.push(queryOf(request));
      return Response.json({
        items: [
          makeSummary({
            id: ACTIVE_ID,
            status: 'active',
            title: 'Wooden study table',
            pricePaise: 450_000,
            viewCount: 12,
            publishedAt: '2026-12-01T00:00:00.000Z',
            expiresAt: '2027-01-30T00:00:00.000Z',
          }),
        ],
        nextCursor: null,
      });
    });
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });

    const card = (await screen.findByText('Wooden study table')).closest('li');
    if (card === null) throw new Error('card');
    expect(within(card).getByText('Active')).toBeTruthy();
    expect(within(card).getByText('12 views')).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
      `/sell/${ACTIVE_ID}/details`,
    );
    expect(within(card).getByRole('button', { name: 'Mark as sold' })).toBeTruthy();
    // Not expiring soon: no renew.
    expect(within(card).queryByRole('button', { name: 'Renew' })).toBeNull();
    expect(queries[0]?.get('status')).toBeNull();
    expect(queries[0]?.get('limit')).toBe('20');

    const drafts = screen.getByRole('tab', { name: 'Drafts' });
    fireEvent.click(drafts);
    expect(router.replace).toHaveBeenCalledWith('/my-listings?tab=draft', { scroll: false });
    expect(drafts.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => {
      expect(queries.at(-1)?.get('status')).toBe('draft');
    });
  });

  it('moves between tabs with the arrow keys', async () => {
    const api = setup(() => Response.json({ items: [], nextCursor: null }));
    renderWithProviders(<MyListingsScreen initialTab="draft" now={() => NOW} />, {
      fetch: api.fetch,
    });
    await screen.findByText('You have no drafts.');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Drafts' }), { key: 'ArrowRight' });
    const next = screen.getByRole('tab', { name: 'In review' });
    expect(next.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(next);
    expect(await screen.findByText('No listings are waiting for review.')).toBeTruthy();
  });

  it('loads more with the cursor', async () => {
    const api = setup((request) =>
      queryOf(request).get('cursor') === 'page-2'
        ? Response.json({
            items: [makeSummary({ id: mediaId(0xb02), title: 'Second page item' })],
            nextCursor: null,
          })
        : Response.json({
            items: [makeSummary({ id: mediaId(0xb01), title: 'First page item' })],
            nextCursor: 'page-2',
          }),
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });
    await screen.findByText('First page item');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Second page item')).toBeTruthy();
    expect(screen.getByText('First page item')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('marks a listing as sold after confirmation', async () => {
    let sold = false;
    const api = setup(
      () =>
        Response.json({
          items: [
            makeSummary({
              id: ACTIVE_ID,
              status: sold ? 'sold' : 'active',
              title: 'Wooden study table',
              pricePaise: 450_000,
              publishedAt: '2026-12-01T00:00:00.000Z',
              expiresAt: '2027-01-30T00:00:00.000Z',
            }),
          ],
          nextCursor: null,
        }),
      {
        [`POST /v1/listings/${ACTIVE_ID}/mark-sold`]: () => {
          sold = true;
          return Response.json({});
        },
      },
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sold' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Mark as sold?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as sold' }));

    expect(await screen.findByText('Marked as sold.')).toBeTruthy();
    expect(api.callsTo('POST', `/v1/listings/${ACTIVE_ID}/mark-sold`)).toHaveLength(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => {
      const card = screen.getByText('Wooden study table').closest('li');
      if (card === null) throw new Error('card');
      expect(within(card).getByText('Sold')).toBeTruthy();
    });
  });

  it('offers continue and delete for drafts, and renew for listings about to expire', async () => {
    const api = setup(() =>
      Response.json({
        items: [
          makeSummary({ id: DRAFT_ID, status: 'draft' }),
          makeSummary({
            id: ACTIVE_ID,
            status: 'active',
            title: 'Expiring soon',
            pricePaise: 100_000,
            publishedAt: '2026-11-21T00:00:00.000Z',
            expiresAt: '2026-12-21T00:00:00.000Z',
          }),
        ],
        nextCursor: null,
      }),
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });
    const draft = (await screen.findByText('Untitled draft')).closest('li');
    if (draft === null) throw new Error('card');
    expect(within(draft).getByText('No price yet')).toBeTruthy();
    expect(within(draft).getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe(
      `/sell/${DRAFT_ID}`,
    );
    expect(within(draft).getByRole('button', { name: 'Delete draft' })).toBeTruthy();

    const expiring = screen.getByText('Expiring soon').closest('li');
    if (expiring === null) throw new Error('card');
    expect(within(expiring).getByRole('button', { name: 'Renew' })).toBeTruthy();
  });

  it('shows an error and retries', async () => {
    let fail = true;
    const api = setup(() =>
      fail
        ? apiError(500, 'internal')
        : Response.json({ items: [makeSummary({ title: 'Back again' })], nextCursor: null }),
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText('Back again')).toBeTruthy();
  });
  it('shows the open offers of each listing with a link to the chats (Step 15)', async () => {
    const api = setup(
      () =>
        Response.json({
          items: [
            makeSummary({ id: ACTIVE_ID, status: 'active', title: 'Wooden study table' }),
            makeSummary({ id: DRAFT_ID, status: 'reserved', title: 'Office chair' }),
          ],
          nextCursor: null,
        }),
      {
        'GET /v1/me/negotiations': (request) => {
          expect(queryOf(request).get('role')).toBe('seller');
          expect(queryOf(request).get('open')).toBe('true');
          return Response.json({
            items: [
              makeNegotiation({ id: mediaId(0xe01), listingId: ACTIVE_ID, role: 'seller' }),
              makeNegotiation({ id: mediaId(0xe02), listingId: ACTIVE_ID, role: 'seller' }),
              makeNegotiation({ id: mediaId(0xe03), listingId: DRAFT_ID, role: 'seller' }),
            ],
            nextCursor: null,
          });
        },
      },
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });
    const table = (await screen.findByText('Wooden study table')).closest('li');
    const chair = screen.getByText('Office chair').closest('li');
    if (table === null || chair === null) throw new Error('card');
    expect(await within(table).findByText(/2 open offers/)).toBeTruthy();
    expect(within(chair).getByText(/1 open offer/)).toBeTruthy();
    expect(within(chair).getByText('Reserved')).toBeTruthy();
    expect(within(table).getByRole('link', { name: 'See chats' }).getAttribute('href')).toBe(
      '/chats',
    );
  });

  it('shows a rejected listing with its moderation reason and what to change', async () => {
    const api = setup(() =>
      Response.json({
        items: [
          makeSummary({
            id: ACTIVE_ID,
            status: 'rejected',
            title: 'Wooden study table',
            pricePaise: 450_000,
            rejectionReason: 'moderation.inappropriate_image',
            moderation: { state: 'rejected', reason: 'moderation.inappropriate_image' },
          }),
          makeSummary({
            id: DRAFT_ID,
            status: 'pending_review',
            title: 'Steel almirah',
            pricePaise: 900_000,
            moderation: { state: 'under_review', reason: null },
          }),
        ],
        nextCursor: null,
      }),
    );
    renderWithProviders(<MyListingsScreen initialTab="all" now={() => NOW} />, {
      fetch: api.fetch,
    });

    const card = (await screen.findByText('Wooden study table')).closest('li');
    if (card === null) throw new Error('card');
    expect(within(card).getByText('Not approved: Inappropriate photo')).toBeTruthy();
    expect(within(card).getByText(/Replace them with clear photos of the item only/)).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Continue' }).getAttribute('href')).toContain(
      `/sell/${ACTIVE_ID}`,
    );
    const review = screen.getByText('Steel almirah').closest('li');
    if (review === null) throw new Error('review card');
    expect(within(review).getByText(/usually within 24 hours/)).toBeTruthy();
  });
});
