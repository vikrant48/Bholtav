// @vitest-environment jsdom
import type { HomeFeed } from '@bholtav/validation';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { CATEGORY_TREE } from '@/test-utils/listings';
import { renderWithProviders } from '@/test-utils/render';
import { makeCard } from '@/test-utils/search';
import { HomeScreen } from './HomeScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));

const PUBLIC_FEED: HomeFeed = {
  location: null,
  sections: [
    { id: 'near_you', items: [] },
    { id: 'recommended', items: [makeCard({ title: 'Wooden study table' })] },
    { id: 'new', items: [] },
  ],
};

const PERSONAL_FEED: HomeFeed = {
  location: { lat: 19.08, lng: 72.88, source: 'query' },
  sections: [
    { id: 'near_you', items: [makeCard({ title: 'Steel almirah' })] },
    { id: 'recommended', items: [] },
    { id: 'new', items: [] },
  ],
};

afterEach(() => {
  cleanup();
});

describe('HomeScreen', () => {
  it('keeps the server feed for signed-out visitors', async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    });
    const { auth } = renderWithProviders(
      <HomeScreen initialFeed={PUBLIC_FEED} categories={CATEGORY_TREE} location={null} />,
      { fetch: api.fetch },
    );
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    expect(screen.getByText('Wooden study table')).toBeTruthy();
    expect(api.callsTo('GET', '/v1/feed/home')).toHaveLength(0);
  });

  it("fetches a signed-in user's own feed with their session and location", async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'GET /v1/feed/home': () => Response.json(PERSONAL_FEED),
    });
    renderWithProviders(
      <HomeScreen
        initialFeed={PUBLIC_FEED}
        categories={CATEGORY_TREE}
        location={{ lat: 19.08, lng: 72.88, city: 'mumbai' }}
      />,
      { fetch: api.fetch },
    );
    // The public feed stays until the personal one arrives.
    expect(screen.getByText('Wooden study table')).toBeTruthy();
    expect(await screen.findByText('Steel almirah')).toBeTruthy();
    expect(screen.queryByText('Wooden study table')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Near you' })).toBeTruthy();

    const [call] = api.callsTo('GET', '/v1/feed/home');
    expect(call?.headers.get('authorization')).toBe('Bearer access-1');
    const sent = api.fetch.mock.calls
      .map(([input]) => new Request(input).url)
      .find((url) => url.includes('/v1/feed/home'));
    expect(sent).toBeDefined();
    const params = new URL(sent ?? '').searchParams;
    expect(params.get('lat')).toBe('19.08');
    expect(params.get('lng')).toBe('72.88');
  });

  it('loads the feed in the browser when the server could not, and retries after an error', async () => {
    let fail = true;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
      'GET /v1/feed/home': () =>
        fail ? apiError(503, 'search.unavailable') : Response.json(PUBLIC_FEED),
    });
    renderWithProviders(
      <HomeScreen initialFeed={null} categories={CATEGORY_TREE} location={null} />,
      { fetch: api.fetch },
    );
    expect(screen.getByTestId('listing-skeletons')).toBeTruthy();
    expect(
      await screen.findByText('Search is not available right now. Please try again in a moment.'),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Wooden study table')).toBeTruthy();
  });
});
