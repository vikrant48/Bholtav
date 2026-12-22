import { describe, expect, it, jest } from '@jest/globals';
import type { HomeFeed, ListingCard, MyProfile } from '@bholtav/api-client';
import { findCity } from '@bholtav/validation';
import { fireEvent, screen } from '@testing-library/react-native';
import type { LocationChoice } from '@/lib/buy/buyer-location';
import { homeFeed, listingCard } from '@/test-utils/buy-fixtures';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { savedListing } from '@/test-utils/saved-fixtures';
import { categoryTree } from '@/test-utils/sell-fixtures';
import { HomeScreen } from './home-screen';

const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

async function renderHome(options: {
  feed: FakeRoute;
  buyerLocation?: LocationChoice;
  language?: 'en' | 'hi';
  routes?: Record<string, FakeRoute>;
}) {
  const api = fakeApi({
    ...options.routes,
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/categories': () => Response.json(categoryTree),
    'GET /v1/feed/home': options.feed,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const callbacks = {
    onSearch: jest.fn<(params?: Record<string, string>) => void>(),
    onOpenCategory: jest.fn<(slug: string) => void>(),
    onOpenListing: jest.fn<(listing: Pick<ListingCard, 'id' | 'title'>) => void>(),
    onOpenAlerts: jest.fn<() => void>(),
    onOpenRecentlyViewed: jest.fn<() => void>(),
  };
  await renderApp(<HomeScreen {...callbacks} />, {
    services,
    ...(options.buyerLocation === undefined ? {} : { buyerLocation: options.buyerLocation }),
    ...(options.language === undefined ? {} : { language: options.language }),
  });
  return { api, ...callbacks };
}

describe('HomeScreen', () => {
  it('shows skeletons until the feed arrives, then its sections', async () => {
    let answer: (feed: HomeFeed) => void = () => undefined;
    const pending = new Promise<HomeFeed>((resolve) => {
      answer = resolve;
    });
    await renderHome({ feed: async () => Response.json(await pending) });

    expect(screen.getByTestId('feed-loading')).toBeTruthy();
    // The placeholders are decorative, so they are hidden from screen readers.
    expect(
      screen.getAllByTestId('listing-skeleton', { includeHiddenElements: true }).length,
    ).toBeGreaterThan(0);

    answer(homeFeed());
    expect(await screen.findByText('Near you')).toBeTruthy();
    expect(screen.getByText('Recommended for you')).toBeTruthy();
    expect(screen.getByText('Just listed')).toBeTruthy();
    expect(screen.getByText('Phone 4')).toBeTruthy();
    expect(screen.queryByTestId('feed-loading')).toBeNull();
  });

  it('asks for the feed around the chosen city', async () => {
    const queries: URLSearchParams[] = [];
    await renderHome({
      buyerLocation: { kind: 'city', slug: 'pune' },
      feed: (_body, request) => {
        queries.push(new URL(request.url).searchParams);
        return Response.json(homeFeed());
      },
    });
    expect(await screen.findByText('Near you')).toBeTruthy();
    const pune = findCity('pune');
    expect(queries[0]?.get('lat')).toBe(String(pune?.lat));
    expect(queries[0]?.get('lng')).toBe(String(pune?.lng));
    expect(screen.getByRole('button', { name: /Near Pune/ })).toBeTruthy();
  });

  it('opens listings, categories, search and "See all"', async () => {
    const { onOpenListing, onOpenCategory, onSearch } = await renderHome({
      feed: () => Response.json(homeFeed()),
    });
    await fireEvent.press(await screen.findByTestId(`card-${listingCard(1).id}`));
    expect(onOpenListing).toHaveBeenCalledWith(listingCard(1));

    await fireEvent.press(await screen.findByText('Mobiles'));
    expect(onOpenCategory).toHaveBeenCalledWith('mobiles');

    await fireEvent.press(screen.getByRole('button', { name: 'See all: Near you' }));
    expect(onSearch).toHaveBeenCalledWith({ sort: 'nearest' });

    await fireEvent.press(screen.getByRole('search'));
    expect(onSearch).toHaveBeenLastCalledWith();
  });

  it('says when there is nothing to show', async () => {
    await renderHome({
      feed: () => Response.json(homeFeed({ sections: [{ id: 'new', items: [] }] })),
    });
    expect(await screen.findByText('No items here yet. Check back soon.')).toBeTruthy();
  });

  it('shows a search outage and retries', async () => {
    let calls = 0;
    await renderHome({
      feed: () => {
        calls += 1;
        return calls === 1 ? apiError(503, 'search.unavailable') : Response.json(homeFeed());
      },
    });
    expect(
      await screen.findByText('Search is not available right now. Please try again in a moment.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Near you')).toBeTruthy();
  });

  it('shows the feed in Hindi', async () => {
    await renderHome({ feed: () => Response.json(homeFeed()), language: 'hi' });
    await screen.findByText('Phone 1');
    expect(screen.queryByText('Near you')).toBeNull();
  });

  it('shows the unread alert count and recently viewed items', async () => {
    const recent = savedListing(1, { title: 'Viewed phone' });
    const { onOpenAlerts, onOpenRecentlyViewed, onOpenListing } = await renderHome({
      feed: () => Response.json(homeFeed()),
      routes: {
        'GET /v1/me/notifications/unread-count': () => Response.json({ unreadCount: 4 }),
        'GET /v1/me/recently-viewed': () =>
          Response.json({ items: [{ listing: recent, viewedAt: '2026-12-20T09:00:00.000Z' }] }),
      },
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Alerts, 4 unread' }));
    expect(onOpenAlerts).toHaveBeenCalled();
    expect(await screen.findByText('Viewed phone')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: /Viewed phone/ }));
    expect(onOpenListing).toHaveBeenCalledWith(recent);
    await fireEvent.press(screen.getByRole('button', { name: 'See all: Recently viewed' }));
    expect(onOpenRecentlyViewed).toHaveBeenCalled();
  });
});
