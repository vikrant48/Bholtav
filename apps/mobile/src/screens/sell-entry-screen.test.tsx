import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { listingSummary, uuid } from '@/test-utils/sell-fixtures';
import { SellEntryScreen } from './sell-entry-screen';

async function renderEntry(listRoute: FakeRoute) {
  const api = fakeApi({ 'GET /v1/me/listings': listRoute });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const callbacks = {
    onStart: jest.fn<() => void>(),
    onOpenDraft: jest.fn<(id: string) => void>(),
    onMyListings: jest.fn<() => void>(),
  };
  await renderApp(<SellEntryScreen {...callbacks} />, { services });
  return { api, ...callbacks };
}

describe('SellEntryScreen', () => {
  it('starts a new listing and opens My listings', async () => {
    const { onStart, onMyListings } = await renderEntry(() =>
      Response.json({ items: [], nextCursor: null }),
    );
    expect(await screen.findByText('You have no drafts.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start a new listing' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'My listings' }));
    expect(onMyListings).toHaveBeenCalledTimes(1);
  });

  it('lists the latest drafts to continue', async () => {
    const draft = listingSummary({ id: uuid(21), title: 'Wooden study table' });
    const { api, onOpenDraft } = await renderEntry(() =>
      Response.json({ items: [draft, listingSummary({ id: uuid(22) })], nextCursor: null }),
    );
    expect(await screen.findByText('Wooden study table')).toBeTruthy();
    expect(screen.getByText('Untitled draft')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: /^Wooden study table, Edited/ }));
    expect(onOpenDraft).toHaveBeenCalledWith(draft.id);

    const [input] = api.fetch.mock.calls[0] ?? [];
    if (input === undefined) throw new Error('No request sent');
    expect(new URL(new Request(input).url).searchParams.get('status')).toBe('draft');
  });

  it('offers Retry when the drafts cannot be loaded', async () => {
    await renderEntry(() =>
      Response.json(
        { statusCode: 500, error: 'Internal Server Error', message: 'internal' },
        { status: 500 },
      ),
    );
    expect(await screen.findByText('Could not load your listings.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
