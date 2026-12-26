import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { apiError, fakeApi, testSession, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp, TEST_DEVICE } from '@/test-utils/render-app';
import { EmailScreen } from './email-screen';

async function renderEmail(routes: Record<string, FakeRoute>) {
  const api = fakeApi(routes);
  const onForgotPassword = jest.fn();
  await renderApp(<EmailScreen onBack={jest.fn()} onForgotPassword={onForgotPassword} />, {
    services: createTestServices({ fetch: api.fetch }),
  });
  return { api, onForgotPassword };
}

async function fill(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}

describe('EmailScreen', () => {
  it('validates with the shared schemas before calling the API', async () => {
    const { api } = await renderEmail({});
    await fill('not-an-email', '');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('signs in with a lower-cased email and the device', async () => {
    const { api } = await renderEmail({
      'POST /v1/auth/email/login': () => Response.json(testSession({ email: 'asha@example.com' })),
    });
    await fill(' Asha@Example.com ', 'any password');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('signed-in')).toBeTruthy();
    expect(api.calls('POST /v1/auth/email/login')[0]?.body).toEqual({
      email: 'asha@example.com',
      password: 'any password',
      device: TEST_DEVICE,
    });
  });

  it('shows the wrong-credentials message', async () => {
    await renderEmail({
      'POST /v1/auth/email/login': () => apiError(401, 'auth.invalid_credentials'),
    });
    await fill('asha@example.com', 'wrong password');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('The email or password is wrong.')).toBeTruthy();
  });

  it('opens Forgot password with the typed email, only when signing in', async () => {
    const { onForgotPassword } = await renderEmail({});
    await fireEvent.changeText(screen.getByLabelText('Email'), ' asha@example.com ');
    await fireEvent.press(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(onForgotPassword).toHaveBeenCalledWith('asha@example.com');

    await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.queryByRole('button', { name: 'Forgot password?' })).toBeNull();
  });

  it('switches to registration, shows the password rule and checks it', async () => {
    const { api } = await renderEmail({
      'POST /v1/auth/email/register': () =>
        Response.json(testSession({ profileComplete: false }), { status: 201 }),
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByText('Create an account')).toBeTruthy();
    expect(screen.getByText('At least 12 characters.')).toBeTruthy();

    await fill('asha@example.com', 'short');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);

    await fill('asha@example.com', 'a long enough passphrase');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('needs-profile')).toBeTruthy();
    expect(api.calls('POST /v1/auth/email/register')).toHaveLength(1);
  });
});
