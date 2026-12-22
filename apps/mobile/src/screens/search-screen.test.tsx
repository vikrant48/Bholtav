import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { ListingCard, ListingSearchResult, MyProfile } from '@bholtav/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import { Alert } from 'react-native';
import type { LocationChoice } from '@/lib/buy/buyer-location';
import { type RouteParams, type SearchState, toRouteParams } from '@/lib/buy/search-state';
import { emptyFacets, listingCard, searchResult } from '@/test-utils/buy-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { categoryDetail, categoryTree } from '@/test-utils/sell-fixtures';
import { SearchScreen } from './search-screen';

jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: () => null,
  Marker: () => null,
}));

const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

/** Keeps the route parameters like the Search route does. */
function Harness({
  initial,
  onChange,
  onOpenListing,
}: {
  initial: RouteParams;
  onChange: (next: SearchState) => void;
  onOpenListing: (listing: ListingCard) => void;
}) {
  const [params, setParams] = useState<RouteParams>(initial);
  return (
    <SearchScreen
      params={params}
      onParamsChange={(next) => {
        onChange(next);
        setParams(toRouteParams(next));
      }}
      onOpenListing={onOpenListing}
    />
  );
}

/** GET /v1/search/listings: pages by cursor ("1", "2"…); records each query. */
function searchRoute(pages: ListingSearchResult[], queries: URLSearchParams[]): FakeRoute {
  return (_body, request) => {
    const query = new URL(request.url).searchParams;
    queries.push(query);
    const index = Number(query.get('cursor') ?? '0');
    return Response.json(pages[index] ?? searchResult([]));
  };
}

async function renderSearch(options: {
  search: FakeRoute;
  params?: RouteParams;
  buyerLocation?: LocationChoice;
  routes?: Record<string, FakeRoute>;
}) {
  const api = fakeApi({
    ...options.routes,
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/categories': () => Response.json(categoryTree),
    'GET /v1/categories/mobile-phones': () => Response.json(categoryDetail),
    'GET /v1/search/listings': options.search,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onChange = jest.fn<(next: SearchState) => void>();
  const onOpenListing = jest.fn<(listing: ListingCard) => void>();
  await renderApp(
    <Harness initial={options.params ?? {}} onChange={onChange} onOpenListing={onOpenListing} />,
    {
      services,
      ...(options.buyerLocation === undefined ? {} : { buyerLocation: options.buyerLocation }),
    },
  );
  return { api, onChange, onOpenListing };
}

describe('SearchScreen', () => {
  it('shows skeletons while the first page loads', async () => {
    await renderSearch({ search: () => new Promise<Response>(() => undefined) });
    expect(screen.getByTestId('results-loading')).toBeTruthy();
    // The placeholders are decorative, so they are hidden from screen readers.
    expect(
      screen.getAllByTestId('listing-skeleton', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);
  });

  it('shows results page by page until the end', async () => {
    const queries: URLSearchParams[] = [];
    const { onOpenListing } = await renderSearch({
      search: searchRoute(
        [
          searchResult([listingCard(1), listingCard(2)], {
            nextCursor: '1',
            total: { value: 3, exact: true },
          }),
          searchResult([listingCard(3)], { facets: null }),
        ],
        queries,
      ),
    });
    expect(await screen.findByText('Phone 1')).toBeTruthy();
    expect(screen.getByText('3 results')).toBeTruthy();
    expect(queries[0]?.get('sort')).toBe('newest');
    expect(queries[0]?.get('limit')).toBe('20');

    await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Phone 3')).toBeTruthy();
    expect(queries.at(-1)?.get('cursor')).toBe('1');
    expect(screen.getByText('You have seen all the results.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`card-${listingCard(3).id}`));
    expect(onOpenListing).toHaveBeenCalledWith(listingCard(3));
  });

  it('searches the typed text and keeps it in the route', async () => {
    const queries: URLSearchParams[] = [];
    const { onChange } = await renderSearch({
      search: searchRoute([searchResult([listingCard(1)])], queries),
    });
    await screen.findByText('Phone 1');
    await fireEvent.changeText(
      screen.getByLabelText('Search mobiles, bikes, furniture…'),
      '  iphone  ',
    );
    await fireEvent(screen.getByLabelText('Search mobiles, bikes, furniture…'), 'submitEditing');

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'iphone', sort: 'relevance' }),
    );
    await waitFor(() => {
      expect(queries.at(-1)?.get('q')).toBe('iphone');
    });
    expect(queries.at(-1)?.get('sort')).toBe('relevance');
  });

  it('applies filters, including the category’s own fields', async () => {
    const queries: URLSearchParams[] = [];
    const facets = emptyFacets({
      conditions: [{ value: 'good', count: 2 }],
      attributes: [
        {
          kind: 'choice',
          key: 'brand',
          values: [
            { value: 'apple', count: 2 },
            { value: 'samsung', count: 1 },
          ],
        },
        { kind: 'range', key: 'ram', min: 2, max: 12 },
      ],
    });
    const { onChange } = await renderSearch({
      params: { category: 'mobile-phones' },
      search: searchRoute([searchResult([listingCard(1)], { facets })], queries),
    });
    await screen.findByText('Phone 1');
    expect(queries[0]?.get('category')).toBe('mobile-phones');

    await fireEvent.press(screen.getByRole('button', { name: 'Filters (1)' }));
    expect(await screen.findByText('More filters for this category')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Apple (2)' }));
    await fireEvent.changeText(screen.getByLabelText('RAM · Min'), '4');
    await fireEvent.changeText(screen.getByLabelText('Min'), '10000');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Good (2)' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Show results' }));

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: 'mobile-phones',
        priceMin: 1_000_000,
        conditions: ['good'],
        attributes: [
          { key: 'brand', values: ['apple'] },
          { key: 'ram', min: 4 },
        ],
      }),
    );
    await waitFor(() => {
      expect(queries.at(-1)?.get('attr.brand')).toBe('apple');
    });
    const last = queries.at(-1);
    expect(last?.get('attr.ram.min')).toBe('4');
    expect(last?.get('priceMin')).toBe('1000000');
    expect(last?.get('condition')).toBe('good');
    expect(screen.getByRole('button', { name: 'Filters (5)' })).toBeTruthy();
  });

  it('refuses a minimum price above the maximum', async () => {
    const { onChange } = await renderSearch({
      search: searchRoute([searchResult([listingCard(1)])], []),
    });
    await screen.findByText('Phone 1');
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    await fireEvent.changeText(screen.getByLabelText('Min'), '5000');
    await fireEvent.changeText(screen.getByLabelText('Max'), '100');
    await fireEvent.press(screen.getByRole('button', { name: 'Show results' }));
    expect(
      screen.getByText('Enter whole rupees, with the minimum not above the maximum.'),
    ).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('sorts, with "nearest" only when a location is known', async () => {
    const queries: URLSearchParams[] = [];
    await renderSearch({
      search: searchRoute([searchResult([listingCard(1)])], queries),
    });
    await screen.findByText('Phone 1');
    await fireEvent.press(screen.getByRole('button', { name: 'Sort: Newest first' }));
    expect(screen.getByRole('radio', { name: 'Nearest first' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Price: low to high' }));
    await waitFor(() => {
      expect(queries.at(-1)?.get('sort')).toBe('price_asc');
    });
  });

  it('sorts by distance from the chosen city', async () => {
    const queries: URLSearchParams[] = [];
    await renderSearch({
      buyerLocation: { kind: 'city', slug: 'delhi' },
      search: searchRoute([searchResult([listingCard(1)])], queries),
    });
    await screen.findByText('Phone 1');
    await fireEvent.press(screen.getByRole('button', { name: 'Sort: Newest first' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Nearest first' }));
    await waitFor(() => {
      expect(queries.at(-1)?.get('sort')).toBe('nearest');
    });
    expect(queries.at(-1)?.get('lat')).toBe('28.6139');
  });

  it('switches between list and map views', async () => {
    await renderSearch({
      search: searchRoute(
        [searchResult([listingCard(1), listingCard(2)], { nextCursor: '1' })],
        [],
      ),
    });
    await screen.findByText('Phone 1');
    await fireEvent.press(screen.getByRole('radio', { name: 'Map' }));
    expect(screen.getByTestId('results-map')).toBeTruthy();
    expect(screen.getByText('Showing 2 loaded items on the map')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load more on the map' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('radio', { name: 'List' }));
    expect(screen.getByText('Phone 2')).toBeTruthy();
  });

  it('shows empty results and search outages', async () => {
    let calls = 0;
    await renderSearch({
      search: () => {
        calls += 1;
        return calls === 1 ? apiError(503, 'search.unavailable') : Response.json(searchResult([]));
      },
    });
    expect(
      await screen.findByText('Search is not available right now. Please try again in a moment.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No items found')).toBeTruthy();
  });

  describe('favourites and saved searches', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('shows hearts from one status call per page and saves an item', async () => {
      const card = listingCard(1);
      // The server remembers saves: the status refetched after a save must agree with it.
      const savedIds = new Set([card.id]);
      const { api } = await renderSearch({
        search: () => Response.json(searchResult([card, listingCard(2)])),
        routes: {
          'GET /v1/me/favorites/status': () => Response.json({ savedIds: [...savedIds] }),
          [`PUT /v1/me/favorites/${listingCard(2).id}`]: () => {
            savedIds.add(listingCard(2).id);
            return new Response(null, { status: 204 });
          },
        },
      });
      expect(
        await screen.findByRole('button', { name: 'Remove Phone 1 from favourites' }),
      ).toBeTruthy();
      expect(api.calls('GET /v1/me/favorites/status')).toHaveLength(1);
      await fireEvent.press(screen.getByRole('button', { name: 'Save Phone 2' }));
      expect(
        await screen.findByRole('button', { name: 'Remove Phone 2 from favourites' }),
      ).toBeTruthy();
      expect(api.calls(`PUT /v1/me/favorites/${listingCard(2).id}`)).toHaveLength(1);
    });

    it('saves the search with a proposed name', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const { api } = await renderSearch({
        params: { q: 'iphone' },
        search: () => Response.json(searchResult([listingCard(1)])),
        routes: {
          'POST /v1/me/saved-searches': (body) =>
            Response.json(
              {
                id: '0193b3a0-7c1e-7d2a-9f00-000000000801',
                name: 'iphone',
                params: (body as { params: Record<string, string> }).params,
                alertsEnabled: true,
                newMatchCount: 0,
                createdAt: '2026-12-20T10:00:00.000Z',
              },
              { status: 201 },
            ),
        },
      });
      await fireEvent.press(await screen.findByRole('button', { name: 'Save search' }));
      expect(screen.getByLabelText('Name')).toHaveDisplayValue('iphone');
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => {
        expect(alert).toHaveBeenCalledWith('Search saved. We will alert you about new items.');
      });
      const body = api.calls('POST /v1/me/saved-searches')[0]?.body as {
        name: string;
        params: Record<string, string>;
        alertsEnabled: boolean;
      };
      expect(body.name).toBe('iphone');
      expect(body.alertsEnabled).toBe(true);
      expect(body.params).toMatchObject({ q: 'iphone', sort: 'relevance' });
      expect(body.params).not.toHaveProperty('limit');
    });

    it('explains a duplicate saved search', async () => {
      await renderSearch({
        search: () => Response.json(searchResult([listingCard(1)])),
        routes: {
          'POST /v1/me/saved-searches': () => apiError(409, 'saved_search.duplicate'),
        },
      });
      await fireEvent.press(await screen.findByRole('button', { name: 'Save search' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('You have already saved this search.')).toBeTruthy();
    });
  });
});
