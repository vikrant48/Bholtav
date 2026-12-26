// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { SettingsScreen } from './SettingsScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings',
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  document.cookie = 'bholtav_theme=; Max-Age=0; Path=/';
});

function signedIn(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    'POST /v1/auth/logout': () => new Response(null, { status: 204 }),
    ...routes,
  });
}

async function renderSettings(api: ReturnType<typeof fakeApi>, onLanguageChange = vi.fn()) {
  const result = renderWithProviders(<SettingsScreen />, { fetch: api.fetch, onLanguageChange });
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
  await waitFor(() => {
    expect(result.auth().profile).not.toBeNull();
  });
  return result;
}

describe('SettingsScreen', () => {
  it('switches the theme at once and saves it in a cookie', async () => {
    await renderSettings(signedIn());

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.cookie).toContain('bholtav_theme=dark');

    fireEvent.click(screen.getByRole('radio', { name: 'Device setting' }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.cookie).toContain('bholtav_theme=system');
  });

  it('links to Change password only for accounts with a password', async () => {
    await renderSettings(signedIn());
    expect(screen.queryByRole('link', { name: 'Change password' })).toBeNull();
    cleanup();

    await renderSettings(
      signedIn({
        'POST /v1/auth/refresh': () => Response.json(makeSession({ hasPassword: true })),
      }),
    );
    expect(screen.getByRole('link', { name: 'Change password' }).getAttribute('href')).toBe(
      '/settings/password',
    );
  });

  it('signs out on the server and locally', async () => {
    const api = signedIn();
    const { auth } = await renderSettings(api);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    const logout = api.callsTo('POST', '/v1/auth/logout')[0];
    expect(logout?.headers.get('authorization')).toBe('Bearer access-1');
  });

  it('signs out of all devices', async () => {
    const api = signedIn({
      'POST /v1/auth/logout-all': () => new Response(null, { status: 204 }),
    });
    const { auth } = await renderSettings(api);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    expect(api.callsTo('POST', '/v1/auth/logout-all')).toHaveLength(1);
  });

  it('keeps the user signed in when sign-out everywhere fails', async () => {
    const api = signedIn({
      'POST /v1/auth/logout-all': () => apiError(429, 'rate_limit.exceeded'),
    });
    const { auth } = await renderSettings(api);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(
      await screen.findByText('Too many attempts. Please wait a little and try again.'),
    ).toBeTruthy();
    expect(auth().status).toBe('signed-in');
  });

  it('deletes the account after confirmation', async () => {
    const api = signedIn({
      'DELETE /v1/auth/account': () => new Response(null, { status: 204 }),
    });
    const { auth } = await renderSettings(api);

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete your account?' });
    // Focus starts on the safe choice.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.callsTo('DELETE', '/v1/auth/account')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    expect(api.callsTo('DELETE', '/v1/auth/account')).toHaveLength(1);
    expect(auth().notice).toBe('account.deleted');
  });

  it('asks the user to sign in again when the sign-in is too old (403)', async () => {
    const api = signedIn({
      'DELETE /v1/auth/account': () => apiError(403, 'auth.reauthentication_required'),
    });
    const { auth } = await renderSettings(api);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    expect(auth().notice).toBe('account.delete_reauth');
    expect(api.callsTo('POST', '/v1/auth/logout')).toHaveLength(1);
  });

  it('shows other delete errors inside the dialog and stays signed in', async () => {
    const api = signedIn({
      'DELETE /v1/auth/account': () => apiError(503, 'something.new'),
    });
    const { auth } = await renderSettings(api);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    const dialog = screen.getByRole('alertdialog');
    expect(await within(dialog).findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(auth().status).toBe('signed-in');
  });

  it('switches language at once and saves it to the profile', async () => {
    const api = signedIn({
      'PUT /v1/me/profile': async (request) =>
        Response.json({ ...makeProfile(), ...((await request.json()) as object) }),
    });
    const onLanguageChange = vi.fn();
    await renderSettings(api, onLanguageChange);

    fireEvent.click(screen.getByRole('radio', { name: 'हिन्दी' }));
    expect(screen.getByRole('button', { name: 'साइन आउट करें' })).toBeTruthy();
    expect(onLanguageChange).toHaveBeenCalledWith('hi');
    await waitFor(() => {
      expect(api.callsTo('PUT', '/v1/me/profile')).toHaveLength(1);
    });
    expect(api.callsTo('PUT', '/v1/me/profile')[0]?.body).toEqual({
      displayName: 'Asha',
      defaultLocation: { lat: 12.97159, lng: 77.59456 },
      defaultLocality: 'Koramangala, Bengaluru',
      preferredLanguage: 'hi',
    });
  });
});
