// @vitest-environment jsdom
import { authMe } from '@bholtav/api-client';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));

afterEach(cleanup);

describe('AuthProvider', () => {
  it('starts loading, then is signed out without a valid cookie', async () => {
    const api = fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
    const { auth } = renderWithProviders(<p />, { fetch: api.fetch });
    expect(auth().status).toBe('loading');
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
  });

  it('is offline when the API cannot be reached, and can retry', async () => {
    let up = false;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => {
        if (!up) throw new TypeError('Failed to fetch');
        return Response.json(makeSession());
      },
      'GET /v1/me/profile': () => Response.json(makeProfile()),
    });
    const { auth } = renderWithProviders(<p />, { fetch: api.fetch });
    await waitFor(() => {
      expect(auth().status).toBe('offline');
    });
    up = true;
    act(() => {
      auth().retry();
    });
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
  });

  it('needs a profile after the first sign-in, then becomes signed in', async () => {
    let complete = false;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
      'GET /v1/auth/me': () => Response.json(makeSession({ profileComplete: complete }).user),
      'GET /v1/me/profile': () => Response.json(makeProfile({ displayName: 'Ravi' })),
    });
    const { auth } = renderWithProviders(<p />, { fetch: api.fetch });
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });

    await act(() => auth().signIn(makeSession({ profileComplete: false })));
    expect(auth().status).toBe('needs-profile');
    expect(auth().profile).toBeNull();

    complete = true;
    let refreshed = false;
    await act(async () => {
      refreshed = await auth().refreshUser();
    });
    expect(refreshed).toBe(true);
    expect(auth().status).toBe('signed-in');
    await waitFor(() => {
      expect(auth().profile?.displayName).toBe('Ravi');
    });
  });

  it('goes to signed-out when the refresh token is rejected during use', async () => {
    let refreshes = 0;
    const api = fakeApi({
      'POST /v1/auth/refresh': () => {
        refreshes += 1;
        return refreshes === 1
          ? Response.json(makeSession())
          : apiError(401, 'auth.refresh_reused');
      },
      'GET /v1/me/profile': () => Response.json(makeProfile()),
      'GET /v1/auth/me': () => apiError(401, 'auth.unauthenticated'),
    });
    const { auth } = renderWithProviders(<p />, { fetch: api.fetch });
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    // The access token is refused, the retry refresh is refused: the session ends.
    await act(async () => {
      await authMe({ client: auth().client });
    });
    expect(auth().status).toBe('signed-out');
  });

  it('remembers why the session ended when the account is suspended (Step 20)', async () => {
    const until = '2027-01-31T00:00:00.000Z';
    const api = fakeApi({
      'POST /v1/auth/refresh': () => apiError(403, 'auth.account_suspended', { until }),
    });
    const { auth } = renderWithProviders(<p />, { fetch: api.fetch });
    await waitFor(() => {
      expect(auth().status).toBe('signed-out');
    });
    expect(auth().restriction).toEqual({ code: 'auth.account_suspended', until });

    await act(() => auth().signIn(makeSession()));
    expect(auth().restriction).toBeNull();
  });
});
