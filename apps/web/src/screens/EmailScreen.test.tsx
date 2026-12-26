// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { EmailScreen } from './EmailScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/login/email',
}));

afterEach(cleanup);

function setup(routes: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    ...routes,
  });
  const result = renderWithProviders(<EmailScreen next={null} />, { fetch: api.fetch });
  const fill = (email: string, password: string) => {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  };
  return { api, fill, ...result };
}

describe('EmailScreen', () => {
  it('validates on the client before calling the API', () => {
    const { api, fill } = setup();
    fill('not-an-email', '');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/email/login')).toHaveLength(0);
  });

  it('signs in with a normalised email', async () => {
    const { api, fill, auth } = setup({
      'POST /v1/auth/email/login': () => Response.json(makeSession({ email: 'asha@example.com' })),
    });
    fill('  Asha@Example.com ', 'any password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => {
      expect(auth().status).toBe('signed-in');
    });
    expect(api.callsTo('POST', '/v1/auth/email/login')[0]?.body).toMatchObject({
      email: 'asha@example.com',
      password: 'any password',
      device: { platform: 'web' },
    });
  });

  it('switches to register mode with the password rules', async () => {
    const { api, fill } = setup({
      'POST /v1/auth/email/register': () => apiError(409, 'auth.email_taken'),
    });
    fill('asha@example.com', '');
    // "Forgot password?" takes the typed address along (sign-in mode only).
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe(
      '/forgot-password?email=asha%40example.com',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('heading', { name: 'Create an account' })).toBeTruthy();
    expect(screen.getByText('At least 12 characters.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Forgot password?' })).toBeNull();

    fill('asha@example.com', 'short');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();

    fill('asha@example.com', 'a long enough passphrase');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText('An account with this email already exists. Sign in instead.'),
    ).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/email/register')).toHaveLength(1);
  });
});
