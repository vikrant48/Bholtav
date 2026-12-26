import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { apiError, fakeApi, testSession, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { ChangePasswordScreen } from './change-password-screen';

async function renderChangePassword(routes: Record<string, FakeRoute>) {
  const api = fakeApi(routes);
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession({ email: 'asha@example.com', hasPassword: true }));
  const onForgotPassword = jest.fn();
  await renderApp(<ChangePasswordScreen onForgotPassword={onForgotPassword} />, { services });
  return { api, onForgotPassword };
}

async function fill(current: string, next: string, repeat: string) {
  await fireEvent.changeText(screen.getByLabelText('Current password'), current);
  await fireEvent.changeText(screen.getByLabelText('New password'), next);
  await fireEvent.changeText(screen.getByLabelText('Repeat new password'), repeat);
}

const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save new password' }));

describe('ChangePasswordScreen', () => {
  it('checks the shared password rules and the repeat before calling the API', async () => {
    const { api } = await renderChangePassword({});
    await fill('', 'short', 'short');
    await save();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();

    await fill('old password', 'a long enough passphrase', 'a different passphrase');
    await save();
    expect(screen.getByText('The two passwords are not the same.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('changes the password, clears the form and stays signed in', async () => {
    const { api } = await renderChangePassword({
      'POST /v1/auth/password/change': () => new Response(null, { status: 204 }),
    });
    await fill('old password', 'a long enough passphrase', 'a long enough passphrase');
    await save();

    expect(
      await screen.findByText('Password changed. Your other devices were signed out.'),
    ).toBeTruthy();
    const [call] = api.calls('POST /v1/auth/password/change');
    expect(call?.body).toEqual({
      currentPassword: 'old password',
      newPassword: 'a long enough passphrase',
    });
    expect(call?.authorization).toBe('Bearer access-1');
    expect(screen.getByLabelText('Current password')).toHaveDisplayValue('');
    expect(screen.getByLabelText('New password')).toHaveDisplayValue('');
    expect(screen.getByTestId('auth-status')).toHaveTextContent('signed-in');
  });

  it('shows a wrong current password at its field and offers the reset link', async () => {
    const { onForgotPassword } = await renderChangePassword({
      'POST /v1/auth/password/change': () => apiError(400, 'auth.wrong_password'),
    });
    await fill('not my password', 'a long enough passphrase', 'a long enough passphrase');
    await save();
    expect(await screen.findByText('Your current password is wrong.')).toBeTruthy();
    expect(screen.queryByText('Password changed. Your other devices were signed out.')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Forgot your current password?' }));
    expect(onForgotPassword).toHaveBeenCalledWith('asha@example.com');
  });
});
