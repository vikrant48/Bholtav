import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { SavedSearch } from '@bholtav/api-client';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { apiError, fakeApi, type FakeRoute, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { profile, savedSearch } from '@/test-utils/saved-fixtures';
import { SavedSearchesScreen } from './saved-searches-screen';

const SEARCH = savedSearch(1, { newMatchCount: 3 });

async function renderSaved(
  routes: Record<string, FakeRoute> = {},
  items: SavedSearch[] = [SEARCH],
) {
  const api = fakeApi({
    'GET /v1/me/profile': () => Response.json(profile),
    'GET /v1/me/saved-searches': () => Response.json({ items }),
    ...routes,
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  const onOpenSearch = jest.fn<(params: Record<string, string>) => void>();
  await renderApp(<SavedSearchesScreen onOpenSearch={onOpenSearch} />, { services });
  return { api, onOpenSearch };
}

describe('SavedSearchesScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists saved searches with their new-item badge and opens one', async () => {
    const { api, onOpenSearch } = await renderSaved({
      [`POST /v1/me/saved-searches/${SEARCH.id}/seen`]: () => new Response(null, { status: 204 }),
    });
    expect(await screen.findByText('Search 1')).toBeTruthy();
    expect(screen.getByText('3 new')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Search 1, 3 new' }));
    expect(onOpenSearch).toHaveBeenCalledWith(SEARCH.params);
    await waitFor(() => {
      expect(api.calls(`POST /v1/me/saved-searches/${SEARCH.id}/seen`)).toHaveLength(1);
    });
  });

  it('turns alerts off', async () => {
    const { api } = await renderSaved({
      [`PATCH /v1/me/saved-searches/${SEARCH.id}`]: (body) =>
        Response.json({ ...SEARCH, ...(body as object) }),
    });
    const toggle = await screen.findByLabelText('Alert me about new items: Search 1');
    await fireEvent(toggle, 'valueChange', false);
    await waitFor(() => {
      expect(api.calls(`PATCH /v1/me/saved-searches/${SEARCH.id}`)[0]?.body).toEqual({
        alertsEnabled: false,
      });
    });
    expect(await screen.findByText('Alerts off')).toBeTruthy();
  });

  it('renames a saved search and shows API errors in the sheet', async () => {
    let fail = true;
    await renderSaved({
      [`PATCH /v1/me/saved-searches/${SEARCH.id}`]: (body) =>
        fail
          ? apiError(404, 'saved_search.not_found')
          : Response.json({ ...SEARCH, ...(body as object) }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Rename: Search 1' }));
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Cheap phones');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This saved search no longer exists.')).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved search updated.')).toBeTruthy();
    expect(screen.getByText('Cheap phones')).toBeTruthy();
  });

  it('deletes after a confirmation', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api } = await renderSaved({
      [`DELETE /v1/me/saved-searches/${SEARCH.id}`]: () => new Response(null, { status: 204 }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete: Search 1' }));
    const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.style === 'destructive')?.onPress?.();
    expect(await screen.findByText('Saved search deleted.')).toBeTruthy();
    expect(api.calls(`DELETE /v1/me/saved-searches/${SEARCH.id}`)).toHaveLength(1);
    expect(screen.queryByText('Search 1')).toBeNull();
  });

  it('shows an empty state', async () => {
    await renderSaved({}, []);
    expect(await screen.findByText('No saved searches yet')).toBeTruthy();
  });
});
