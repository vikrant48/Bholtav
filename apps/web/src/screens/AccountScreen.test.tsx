// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { AccountScreen } from './AccountScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/profile',
}));

afterEach(cleanup);

describe('AccountScreen', () => {
  it('shows who is signed in with links to Settings and the activity pages', async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(makeSession()),
      'GET /v1/me/profile': () => Response.json(makeProfile()),
    });
    renderWithProviders(<AccountScreen />, { fetch: api.fetch });

    expect(await screen.findByText('Signed in as +91 98765 43210')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings');
    expect(screen.getByRole('link', { name: /My listings/ }).getAttribute('href')).toBe(
      '/my-listings',
    );
    // Sign-out and account deletion moved to Settings.
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });
});
