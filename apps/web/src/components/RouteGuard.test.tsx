// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { RouteGuard } from './RouteGuard';

const nav = vi.hoisted(() => ({
  pathname: '/',
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  usePathname: () => nav.pathname,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

function at(path: string) {
  window.history.replaceState(null, '', path);
  nav.pathname = path.split('?')[0] ?? path;
}

describe('RouteGuard', () => {
  it('sends signed-out users from a protected page to sign-in with a return path', async () => {
    at('/sell');
    const api = fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
    renderWithProviders(
      <RouteGuard>
        <p>secret</p>
      </RouteGuard>,
      { fetch: api.fetch },
    );
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    await waitFor(() => {
      expect(nav.router.replace).toHaveBeenCalledWith('/login?next=%2Fsell');
    });
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('sends signed-in users from sign-in to the requested page', async () => {
    at('/login?next=/chats');
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
    });
    renderWithProviders(
      <RouteGuard>
        <p>login</p>
      </RouteGuard>,
      { fetch: api.fetch },
    );
    await waitFor(() => {
      expect(nav.router.replace).toHaveBeenCalledWith('/chats');
    });
  });

  it('ignores an external next and sends users without a profile to setup', async () => {
    at('/login?next=//evil.example');
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession({ profileComplete: false })),
    });
    renderWithProviders(
      <RouteGuard>
        <p>login</p>
      </RouteGuard>,
      { fetch: api.fetch },
    );
    await waitFor(() => {
      expect(nav.router.replace).toHaveBeenCalledWith('/profile/setup');
    });
  });

  it('shows public pages while the session is being checked', () => {
    at('/');
    const api = fakeApi({ 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') });
    renderWithProviders(
      <RouteGuard>
        <p>home</p>
      </RouteGuard>,
      { fetch: api.fetch },
    );
    expect(screen.getByText('home')).toBeTruthy();
  });
});
