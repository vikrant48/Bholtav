// @vitest-environment jsdom
import type { SavedSearch } from '@bholtav/api-client';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import {
  makeNewMatchesAlert,
  makePriceDropAlert,
  makeSavedSearch,
  SAVED_LISTING_ID,
  SAVED_SEARCH_ID,
} from '@/test-utils/favorites';
import { renderWithProviders } from '@/test-utils/render';
import { AlertsScreen } from './AlertsScreen';
import { SavedSearchesScreen } from './SavedSearchesScreen';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

function signedIn(routes: Parameters<typeof fakeApi>[0]) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SavedSearchesScreen', () => {
  it('shows each search with its new count and opens it (marking it seen)', async () => {
    const api = signedIn({
      'GET /v1/me/saved-searches': () => Response.json({ items: [makeSavedSearch()] }),
      [`POST /v1/me/saved-searches/${SAVED_SEARCH_ID}/seen`]: () =>
        new Response(null, { status: 204 }),
    });
    renderWithProviders(<SavedSearchesScreen />, { fetch: api.fetch });
    expect(await screen.findByText('Phones near me')).toBeTruthy();
    expect(screen.getByText('3 new')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show results' }));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith('/search?q=iphone&category=mobiles');
    });
    expect(api.callsTo('POST', `/v1/me/saved-searches/${SAVED_SEARCH_ID}/seen`)).toHaveLength(1);
  });

  it('turns alerts off and rolls back when the API refuses', async () => {
    let refuse = false;
    const api = signedIn({
      'GET /v1/me/saved-searches': () => Response.json({ items: [makeSavedSearch()] }),
      [`PATCH /v1/me/saved-searches/${SAVED_SEARCH_ID}`]: async (request) => {
        if (refuse) return apiError(404, 'saved_search.not_found');
        const body = (await request.json()) as Partial<SavedSearch>;
        return Response.json(makeSavedSearch(body));
      },
    });
    renderWithProviders(<SavedSearchesScreen />, { fetch: api.fetch });
    const toggle = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: 'Alert me about new items',
    });
    fireEvent.click(toggle);
    expect(await screen.findByText('Saved search updated.')).toBeTruthy();
    expect(toggle.checked).toBe(false);
    expect(api.callsTo('PATCH', `/v1/me/saved-searches/${SAVED_SEARCH_ID}`)[0]?.body).toEqual({
      alertsEnabled: false,
    });

    refuse = true;
    fireEvent.click(toggle);
    expect(await screen.findByText('This saved search no longer exists.')).toBeTruthy();
    expect(toggle.checked).toBe(false);
  });

  it('deletes a search after confirming', async () => {
    const api = signedIn({
      'GET /v1/me/saved-searches': () => Response.json({ items: [makeSavedSearch()] }),
      [`DELETE /v1/me/saved-searches/${SAVED_SEARCH_ID}`]: () =>
        new Response(null, { status: 204 }),
    });
    renderWithProviders(<SavedSearchesScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete' });
    expect(
      within(dialog).getByText('Delete “Phones near me”? You will no longer get alerts for it.'),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Saved search deleted.')).toBeTruthy();
    expect(screen.getByText('No saved searches yet')).toBeTruthy();
  });
});

describe('AlertsScreen', () => {
  it('renders alerts from their data and marks all as read', async () => {
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({
          items: [makeNewMatchesAlert(), makePriceDropAlert()],
          nextCursor: null,
          unreadCount: 2,
        }),
      'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch });
    expect(await screen.findByText('3 new items for “Phones near me”')).toBeTruthy();
    expect(screen.getByText('iPhone 13, 128 GB is now ₹32,000 (was ₹35,000)')).toBeTruthy();
    expect(screen.getByText('2 unread')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => {
      expect(screen.queryByText('2 unread')).toBeNull();
    });
    expect(api.callsTo('POST', '/v1/me/notifications/read')[0]?.body).toEqual({ all: true });
  });

  it('opens the product page of a price drop and marks the alert read', async () => {
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({ items: [makePriceDropAlert()], nextCursor: null, unreadCount: 1 }),
      'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByText('iPhone 13, 128 GB is now ₹32,000 (was ₹35,000)'));
    expect(router.push).toHaveBeenCalledWith(`/item/iphone-13-128-gb-${SAVED_LISTING_ID}`);
    await waitFor(() => {
      expect(api.callsTo('POST', '/v1/me/notifications/read')[0]?.body).toEqual({
        ids: [makePriceDropAlert().id],
      });
    });
  });

  it('opens the saved search of a new-items alert', async () => {
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({ items: [makeNewMatchesAlert()], nextCursor: null, unreadCount: 1 }),
      'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
      'GET /v1/me/saved-searches': () => Response.json({ items: [makeSavedSearch()] }),
      [`POST /v1/me/saved-searches/${SAVED_SEARCH_ID}/seen`]: () =>
        new Response(null, { status: 204 }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByText('3 new items for “Phones near me”'));
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith('/search?q=iphone&category=mobiles');
    });
  });

  it('says so when the saved search was deleted', async () => {
    const api = signedIn({
      'GET /v1/me/notifications': () =>
        Response.json({ items: [makeNewMatchesAlert()], nextCursor: null, unreadCount: 1 }),
      'POST /v1/me/notifications/read': () => new Response(null, { status: 204 }),
      'GET /v1/me/saved-searches': () => Response.json({ items: [] }),
    });
    renderWithProviders(<AlertsScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByText('3 new items for “Phones near me”'));
    expect(await screen.findByText('This saved search no longer exists.')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });
});
