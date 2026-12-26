// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { ForgotPasswordScreen } from './ForgotPasswordScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/forgot-password',
}));

afterEach(cleanup);

function setup(routes: Parameters<typeof fakeApi>[0] = {}, initialEmail = '') {
  const api = fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    ...routes,
  });
  renderWithProviders(<ForgotPasswordScreen initialEmail={initialEmail} />, { fetch: api.fetch });
  return api;
}

describe('ForgotPasswordScreen', () => {
  it('validates the address on the client before calling the API', () => {
    const api = setup();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/forgot')).toHaveLength(0);
  });

  it('sends the link to the address from ?email= and says where it went', async () => {
    const api = setup(
      { 'POST /v1/auth/password/forgot': () => Response.json({ expiresInMinutes: 30 }) },
      ' Asha@Example.com ',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(screen.getByText(/asha@example\.com.*30 minutes/)).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/forgot')[0]?.body).toEqual({
      email: 'asha@example.com',
    });
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/login/email',
    );
  });

  it('shows why the email could not be sent', async () => {
    setup(
      { 'POST /v1/auth/password/forgot': () => apiError(503, 'auth.email_unavailable') },
      'asha@example.com',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send link' }));
    expect(
      await screen.findByText('We could not send the email right now. Please try again shortly.'),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull();
  });
});
