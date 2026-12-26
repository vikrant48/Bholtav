// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { ChangePasswordScreen } from './ChangePasswordScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings/password',
}));

afterEach(cleanup);

async function renderSignedIn(routes: Parameters<typeof fakeApi>[0] = {}, hasPassword = true) {
  const api = fakeApi({
    'POST /v1/auth/refresh': () =>
      Response.json(makeSession({ email: 'asha@example.com', hasPassword })),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    ...routes,
  });
  const result = renderWithProviders(<ChangePasswordScreen />, { fetch: api.fetch });
  await waitFor(() => {
    expect(result.auth().status).toBe('signed-in');
  });
  const fill = (current: string, next: string, confirm: string) => {
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: current } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: next } });
    fireEvent.change(screen.getByLabelText('Repeat new password'), {
      target: { value: confirm },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
  };
  return { api, fill, ...result };
}

describe('ChangePasswordScreen', () => {
  it('checks the new password twice, then saves it and stays signed in', async () => {
    const { api, fill, auth } = await renderSignedIn({
      'POST /v1/auth/password/change': () => new Response(null, { status: 204 }),
    });
    expect(
      screen.getByRole('link', { name: 'Forgot your current password?' }).getAttribute('href'),
    ).toBe('/forgot-password?email=asha%40example.com');

    fill('old password', 'short', 'other');
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    expect(screen.getByText('The two passwords are not the same.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/change')).toHaveLength(0);

    fill('old password', 'a long enough passphrase', 'a long enough passphrase');
    expect(
      await screen.findByText('Password changed. Your other devices were signed out.'),
    ).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/password/change')[0]?.body).toEqual({
      currentPassword: 'old password',
      newPassword: 'a long enough passphrase',
    });
    expect(screen.getByLabelText<HTMLInputElement>('Current password').value).toBe('');
    expect(auth().status).toBe('signed-in');
  });

  it('shows a wrong current password at its field', async () => {
    const { fill } = await renderSignedIn({
      'POST /v1/auth/password/change': () => apiError(400, 'auth.wrong_password'),
    });
    fill('wrong password', 'a long enough passphrase', 'a long enough passphrase');
    expect(await screen.findByText('Your current password is wrong.')).toBeTruthy();
    expect(screen.getByLabelText('Current password').getAttribute('aria-invalid')).toBe('true');
  });

  it('has no form for accounts without a password', async () => {
    await renderSignedIn({}, false);
    expect(
      screen.getByText(
        'This account has no password. Sign in with your phone number, Google or Apple.',
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Current password')).toBeNull();
  });
});
