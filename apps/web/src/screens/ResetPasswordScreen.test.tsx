// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { ResetPasswordScreen } from './ResetPasswordScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/reset-password',
}));

/** 32 bytes, base64url: what the API puts in the emailed link. */
const TOKEN = 'q8X2v1n0Zr5bT7kYw3HsLdE9uA4cGfJmPiOxRtWzQeV';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function openLink(hash: string, routes: Parameters<typeof fakeApi>[0] = {}) {
  window.history.replaceState(null, '', `/reset-password${hash}`);
  const api = fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    ...routes,
  });
  const result = renderWithProviders(<ResetPasswordScreen />, { fetch: api.fetch });
  const fill = (password: string, confirm: string) => {
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
    fireEvent.change(screen.getByLabelText('Repeat new password'), { target: { value: confirm } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
  };
  return { api, fill, ...result };
}

describe('ResetPasswordScreen', () => {
  it('takes the token from the fragment, saves the password and ends the session here', async () => {
    const { api, fill, auth } = openLink(`#token=${TOKEN}`, {
      'POST /v1/auth/refresh': () => Response.json(makeSession({ hasPassword: true })),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'POST /v1/auth/password/reset': () => new Response(null, { status: 204 }),
    });
    // The token never stays in the address bar.
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/reset-password');
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });

    fill('a long enough passphrase', 'a different passphrase');
    expect(screen.getByText('The two passwords are not the same.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/reset')).toHaveLength(0);

    fill('a long enough passphrase', 'a long enough passphrase');
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/reset')[0]?.body).toEqual({
      token: TOKEN,
      password: 'a long enough passphrase',
    });
    expect(auth().status).toBe('signed-out');
    // The server already revoked the session: no sign-out call.
    expect(api.callsTo('POST', '/v1/auth/logout')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login/email');
  });

  it('explains an incomplete link without calling the API', () => {
    const { api } = openLink('#token=cut-off');
    expect(
      screen.getByText(
        'This link is incomplete. Open the link from the email again, or ask for a new one.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ask for a new link' }).getAttribute('href')).toBe(
      '/forgot-password',
    );
    expect(screen.queryByLabelText('New password')).toBeNull();
    expect(api.callsTo('POST', '/v1/auth/password/reset')).toHaveLength(0);
  });

  it('offers a new link when this one expired or was used', async () => {
    const { fill } = openLink(`#token=${TOKEN}`, {
      'POST /v1/auth/password/reset': () => apiError(400, 'auth.reset_link_invalid'),
    });
    fill('a long enough passphrase', 'a long enough passphrase');
    expect(
      await screen.findByText('This link has expired or was already used. Ask for a new one.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toBeTruthy();
  });
});
