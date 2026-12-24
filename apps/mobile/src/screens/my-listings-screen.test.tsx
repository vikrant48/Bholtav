import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { MyListing, MyListingSummary } from '@bholtav/api-client';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { negotiation } from '@/test-utils/offer-fixtures';
import { completeListing, listingSummary, uuid } from '@/test-utils/sell-fixtures';
import { MyListingsScreen } from './my-listings-screen';

const ACTIVE = listingSummary({
  id: uuid(11),
  status: 'active',
  title: 'iPhone 13, 128 GB',
  pricePaise: 3_500_000,
  viewCount: 12,
  publishedAt: '2026-12-10T09:00:00.000Z',
  expiresAt: '2027-02-08T09:00:00.000Z',
});
const DRAFT = listingSummary({ id: uuid(12), status: 'draft' });
const REJECTED = listingSummary({
  id: uuid(13),
  status: 'rejected',
  title: 'Old sofa',
  rejectionReason: 'listing.rejected.media_not_ready',
  moderation: { state: 'rejected', reason: 'listing.rejected.media_not_ready' },
});

/** GET /v1/me/listings answering by `status` and `cursor` (pages of the given items). */
function listRoute(pages: Record<string, MyListingSummary[][]>): FakeRoute {
  return (_body, request) => {
    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? 'all';
    const cursor = url.searchParams.get('cursor');
    const list = pages[status] ?? [[]];
    const index = cursor === null ? 0 : Number(cursor);
    const next = index + 1 < list.length ? String(index + 1) : null;
    return Response.json({ items: list[index] ?? [], nextCursor: next });
  };
}

async function renderList(routes: Record<string, FakeRoute>) {
  const api = fakeApi(routes);
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onOpen = jest.fn<(id: string) => void>();
  const onSell = jest.fn<() => void>();
  const onOpenOffers = jest.fn<() => void>();
  await renderApp(
    <MyListingsScreen onOpen={onOpen} onSell={onSell} onOpenOffers={onOpenOffers} />,
    { services },
  );
  return { api, onOpen, onSell, onOpenOffers };
}

/** Presses the destructive button of the last Alert. */
async function confirmAlert(alert: jest.SpiedFunction<typeof Alert.alert>) {
  const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
  await act(() => {
    buttons.find((button) => button.style === 'destructive')?.onPress?.();
  });
}

describe('MyListingsScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists the seller’s listings with their status, price and actions', async () => {
    await renderList({
      'GET /v1/me/listings': listRoute({ all: [[ACTIVE, DRAFT, REJECTED]] }),
    });
    expect(await screen.findByText('iPhone 13, 128 GB')).toBeTruthy();
    expect(screen.getByText('₹35,000')).toBeTruthy();
    expect(screen.getByText('12 views')).toBeTruthy();
    expect(screen.getByText('Untitled draft')).toBeTruthy();
    expect(screen.getByText(/Not approved:/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark as sold' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete draft' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Continue' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Edit and publish again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('explains moderation: under review, and rejected with the reason and what to change', async () => {
    const underReview = listingSummary({
      id: uuid(15),
      status: 'pending_review',
      title: 'Table lamp',
      moderation: { state: 'under_review', reason: null },
    });
    const prohibited = listingSummary({
      id: uuid(16),
      status: 'rejected',
      title: 'Hunting knife',
      rejectionReason: 'moderation.prohibited_item',
      moderation: { state: 'rejected', reason: 'moderation.prohibited_item' },
    });
    const { onOpen } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[underReview, prohibited]] }),
    });
    const review = within(await screen.findByTestId(`listing-moderation-${underReview.id}`));
    expect(review.getByText('Under review')).toBeTruthy();
    expect(review.getByText(/usually within 24 hours/)).toBeTruthy();

    const rejected = within(screen.getByTestId(`listing-moderation-${prohibited.id}`));
    expect(rejected.getByText('Not approved: Prohibited item')).toBeTruthy();
    expect(rejected.getByText(/This item is not allowed on Bholtav/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Edit and publish again' }));
    expect(onOpen).toHaveBeenCalledWith(prohibited.id);
  });

  it('shows the open offers per listing and links them to the chats', async () => {
    const reserved = listingSummary({ id: uuid(14), status: 'reserved', title: 'Sofa' });
    const { api, onOpenOffers } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[ACTIVE, reserved]] }),
      'GET /v1/me/negotiations': () =>
        Response.json({
          items: [
            negotiation(uuid(801), ACTIVE.id, { id: uuid(1601) }),
            negotiation(uuid(802), ACTIVE.id, { id: uuid(1602), status: 'awaiting_buyer' }),
            negotiation(uuid(803), reserved.id, { id: uuid(1603), isBackup: true }),
          ],
          nextCursor: null,
        }),
    });
    expect(await screen.findByText('2 open offers')).toBeTruthy();
    expect(screen.getByText('1 open offer')).toBeTruthy();
    const query = api.calls('GET /v1/me/negotiations')[0];
    expect(query).toBeDefined();
    await fireEvent.press(screen.getByText('2 open offers'));
    expect(onOpenOffers).toHaveBeenCalled();
    // A reserved listing can be marked sold (deal completed in person).
    expect(screen.getAllByRole('button', { name: 'Mark as sold' })).toHaveLength(2);
  });

  it('filters by status with the tabs', async () => {
    const { api } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[ACTIVE, DRAFT]], draft: [[DRAFT]] }),
    });
    await screen.findByText('iPhone 13, 128 GB');
    expect(screen.getByRole('tab', { name: 'All' })).toHaveProp('accessibilityState', {
      selected: true,
    });

    await fireEvent.press(screen.getByRole('tab', { name: 'Drafts' }));
    // The tab shows a loading state between the two lists: wait for the drafts themselves.
    expect(await screen.findByText('Untitled draft')).toBeTruthy();
    expect(screen.queryByText('iPhone 13, 128 GB')).toBeNull();
    const urls = api.fetch.mock.calls.map(([input]) => new Request(input).url);
    expect(urls.some((url) => new URL(url).searchParams.get('status') === 'draft')).toBe(true);
    expect(screen.getByRole('tab', { name: 'Drafts' })).toHaveProp('accessibilityState', {
      selected: true,
    });
  });

  it('shows an empty state with a Sell button', async () => {
    const { onSell } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[]] }),
    });
    expect(await screen.findByText('You have not listed anything yet.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sell an item' }));
    expect(onSell).toHaveBeenCalledTimes(1);
  });

  it('loads more pages with the cursor', async () => {
    await renderList({
      'GET /v1/me/listings': listRoute({ all: [[ACTIVE], [DRAFT]] }),
    });
    await screen.findByText('iPhone 13, 128 GB');
    expect(screen.queryByText('Untitled draft')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Untitled draft')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('opens a draft in the wizard', async () => {
    const { onOpen } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[DRAFT]] }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Continue' }));
    expect(onOpen).toHaveBeenCalledWith(DRAFT.id);
  });

  it('marks a listing as sold after confirming', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const sold: MyListing = completeListing({ id: ACTIVE.id, status: 'sold' });
    const { api } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[ACTIVE]] }),
      [`POST /v1/listings/${ACTIVE.id}/mark-sold`]: () => Response.json(sold),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Mark as sold' }));
    expect(alert).toHaveBeenCalledWith('Mark as sold?', expect.any(String), expect.any(Array));
    expect(api.calls(`POST /v1/listings/${ACTIVE.id}/mark-sold`)).toHaveLength(0);

    await confirmAlert(alert);
    expect(await screen.findByText('Marked as sold.')).toBeTruthy();
    expect(api.calls(`POST /v1/listings/${ACTIVE.id}/mark-sold`)).toHaveLength(1);
  });

  it('deletes a draft after confirming', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[DRAFT]] }),
      [`DELETE /v1/listings/${DRAFT.id}`]: () => new Response(null, { status: 204 }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete draft' }));
    expect(alert).toHaveBeenCalledWith(
      'Delete this draft?',
      'The draft, its photos and its video will be deleted.',
      expect.any(Array),
    );
    await confirmAlert(alert);
    expect(await screen.findByText('Draft deleted.')).toBeTruthy();
    expect(api.calls(`DELETE /v1/listings/${DRAFT.id}`)).toHaveLength(1);
  });

  it('does nothing when the seller cancels', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    const { api } = await renderList({
      'GET /v1/me/listings': listRoute({ all: [[DRAFT]] }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete draft' }));
    const buttons: AlertButton[] = alert.mock.calls.at(-1)?.[2] ?? [];
    await act(() => {
      buttons.find((button) => button.style === 'cancel')?.onPress?.();
    });
    expect(api.calls(`DELETE /v1/listings/${DRAFT.id}`)).toHaveLength(0);
  });

  it('shows an error with Retry when the list cannot be loaded', async () => {
    await renderList({
      'GET /v1/me/listings': () =>
        Response.json(
          { statusCode: 500, error: 'Internal Server Error', message: 'internal' },
          { status: 500 },
        ),
    });
    expect(await screen.findByText('Could not load your listings.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
