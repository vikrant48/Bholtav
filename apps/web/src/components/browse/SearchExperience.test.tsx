// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTHING_LOCKED,
  parseSearchState,
  searchApiParams,
  paramsKey,
} from '@/lib/browse/search-url';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { makeSavedSearch } from '@/test-utils/favorites';
import { CATEGORY_TREE } from '@/test-utils/listings';
import { renderWithProviders } from '@/test-utils/render';
import { makeCard, makeSearchResult } from '@/test-utils/search';
import { SearchExperience, type SearchExperienceProps } from './SearchExperience';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

type Handler = (request: Request) => Response | Promise<Response>;

function queryOf(request: Request): URLSearchParams {
  return new URL(request.url).searchParams;
}

function setup(search: Handler, extra: Record<string, Handler> = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    'GET /v1/search/listings': search,
    ...extra,
  });
}

function renderSearch(fetch: typeof globalThis.fetch, props: Partial<SearchExperienceProps> = {}) {
  return renderWithProviders(
    <SearchExperience
      basePath="/search"
      initialState={parseSearchState({})}
      initialView="grid"
      locked={NOTHING_LOCKED}
      categories={CATEGORY_TREE}
      buyerLocation={null}
      {...props}
    />,
    { fetch },
  );
}

/**
 * A phone-sized screen (filters in a sheet). jsdom answers media queries for a 1024 px wide
 * window, which is the desktop layout (filters in a side panel).
 */
function emulatePhoneScreen() {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation(() => matchMedia('not all'));
}

beforeEach(() => {
  window.history.replaceState(null, '', '/search');
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('SearchExperience', () => {
  it('shows skeletons, then results, then loads the next page', async () => {
    const first = makeCard({ title: 'Wooden study table' });
    const second = makeCard({ title: 'Office chair' });
    const cursors: (string | null)[] = [];
    const api = setup((request) => {
      const cursor = queryOf(request).get('cursor');
      cursors.push(cursor);
      return Response.json(
        cursor === null
          ? makeSearchResult({
              items: [first],
              nextCursor: 'page-2',
              total: { value: 2, exact: true },
            })
          : makeSearchResult({ items: [second], nextCursor: null, facets: null }),
      );
    });
    renderSearch(api.fetch);

    expect(screen.getByTestId('listing-skeletons')).toBeTruthy();
    expect(await screen.findByText('Wooden study table')).toBeTruthy();
    expect(screen.queryByTestId('listing-skeletons')).toBeNull();
    expect(screen.getByText('2 results')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Wooden study table/ }).getAttribute('href')).toBe(
      `/item/wooden-study-table-${first.id}`,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show more results' }));
    expect(await screen.findByText('Office chair')).toBeTruthy();
    expect(screen.getByText('Wooden study table')).toBeTruthy();
    expect(screen.getByText('You have seen all the results.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more results' })).toBeNull();
    expect(cursors).toEqual([null, 'page-2']);
  });

  it('uses the server-rendered first page without fetching it again', async () => {
    const state = parseSearchState({ category: 'mobiles' });
    const api = setup(() =>
      Response.json(makeSearchResult({ items: [makeCard({ title: 'Fetched' })] })),
    );
    renderSearch(api.fetch, {
      initialState: state,
      initialPage: makeSearchResult({ items: [makeCard({ title: 'From the server' })] }),
    });
    expect(screen.getByText('From the server')).toBeTruthy();
    // Wait for the session check so any search call would have happened.
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/auth/refresh')).toHaveLength(1);
    });
    expect(api.callsTo('GET', '/v1/search/listings')).toHaveLength(0);
    expect(paramsKey(searchApiParams(state, null))).toContain('category=mobiles');
  });

  it('applies filters from the sheet and writes them to the URL', async () => {
    emulatePhoneScreen();
    const queries: URLSearchParams[] = [];
    const api = setup((request) => {
      queries.push(queryOf(request));
      return Response.json(makeSearchResult({ items: [makeCard({ title: 'Some phone' })] }));
    });
    renderSearch(api.fetch);
    await screen.findByText('Some phone');

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Good (7)' }));
    fireEvent.change(within(dialog).getAllByLabelText('Min')[0] as HTMLElement, {
      target: { value: '1,000' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show results' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(queries).toHaveLength(2);
    });
    expect(queries[1]?.get('condition')).toBe('good');
    expect(queries[1]?.get('priceMin')).toBe('100000');
    const url = new URLSearchParams(window.location.search);
    expect(url.get('condition')).toBe('good');
    expect(url.get('priceMin')).toBe('100000');
    expect(screen.getByRole('button', { name: 'Filters (2)' })).toBeTruthy();
  });

  it('changes the sort and the view through the URL', async () => {
    const queries: URLSearchParams[] = [];
    const api = setup((request) => {
      queries.push(queryOf(request));
      return Response.json(makeSearchResult());
    });
    renderSearch(api.fetch);
    await waitFor(() => {
      expect(queries).toHaveLength(1);
    });

    const sort = screen.getByLabelText('Sort by');
    // "Nearest" needs a location.
    expect(
      within(sort).getByRole<HTMLOptionElement>('option', { name: 'Nearest first' }).disabled,
    ).toBe(true);
    fireEvent.change(sort, { target: { value: 'price_asc' } });
    await waitFor(() => {
      expect(queries).toHaveLength(2);
    });
    expect(queries[1]?.get('sort')).toBe('price_asc');
    expect(window.location.search).toBe('?sort=price_asc');

    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByRole('button', { name: 'List' }).getAttribute('aria-pressed')).toBe('true');
    expect(window.location.search).toBe('?sort=price_asc&view=list');
  });

  it('offers a retry when search is unavailable', async () => {
    let calls = 0;
    const api = setup(() => {
      calls += 1;
      return calls === 1
        ? apiError(503, 'search.unavailable')
        : Response.json(makeSearchResult({ items: [makeCard({ title: 'Back again' })] }));
    });
    renderSearch(api.fetch);
    expect(
      await screen.findByText('Search is not available right now. Please try again in a moment.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Back again')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    const api = setup(() =>
      Response.json(makeSearchResult({ items: [], total: { value: 0, exact: true } })),
    );
    renderSearch(api.fetch);
    expect(await screen.findByRole('heading', { name: 'No items found' })).toBeTruthy();
  });

  it('adds the buyer location to the search for distances', async () => {
    const queries: URLSearchParams[] = [];
    const api = setup((request) => {
      queries.push(queryOf(request));
      return Response.json(makeSearchResult());
    });
    renderSearch(api.fetch, { buyerLocation: { lat: 12.97, lng: 77.59, city: 'bengaluru' } });
    await waitFor(() => {
      expect(queries).toHaveLength(1);
    });
    expect(queries[0]?.get('lat')).toBe('12.97');
    expect(queries[0]?.get('lng')).toBe('77.59');
    expect(queries[0]?.get('radiusKm')).toBeNull();
    expect(await screen.findByText(/2\.4 km away/)).toBeTruthy();
  });

  it('sends signed-out users to sign-in before saving a search', async () => {
    window.history.replaceState(null, '', '/search?q=iphone');
    const api = setup(() =>
      Response.json(makeSearchResult({ items: [makeCard({ title: 'iPhone 13' })] })),
    );
    renderSearch(api.fetch, { initialState: parseSearchState({ q: 'iphone' }) });
    expect(await screen.findByText('iPhone 13')).toBeTruthy();
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/auth/refresh')).toHaveLength(1);
    });
    expect(screen.queryByRole('button', { name: 'Save iPhone 13' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save search' }));
    expect(router.push).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent('/search?q=iphone')}`,
    );
  });

  it('shows hearts and saves the search for signed-in users', async () => {
    const card = makeCard({ title: 'iPhone 13' });
    const api = setup(() => Response.json(makeSearchResult({ items: [card] })), {
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'GET /v1/me/favorites/status': () => Response.json({ savedIds: [card.id] }),
      [`DELETE /v1/me/favorites/${card.id}`]: () => new Response(null, { status: 204 }),
      'POST /v1/me/saved-searches': () => Response.json(makeSavedSearch(), { status: 201 }),
    });
    renderSearch(api.fetch, { initialState: parseSearchState({ q: 'iphone' }) });
    const heart = await screen.findByRole('button', {
      name: 'Remove iPhone 13 from favourites',
    });
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(heart);
    expect(
      (await screen.findByRole('button', { name: 'Save iPhone 13' })).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(api.callsTo('DELETE', `/v1/me/favorites/${card.id}`)).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save search' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this search' });
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe(
      'iphone',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save search' }));
    expect(
      await screen.findByText('Search saved. We will alert you about new items.'),
    ).toBeTruthy();
    expect(api.callsTo('POST', '/v1/me/saved-searches')[0]?.body).toMatchObject({
      name: 'iphone',
      params: { q: 'iphone' },
      alertsEnabled: true,
    });
  });
});
