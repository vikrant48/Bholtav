import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { apiError, fakeApi, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { ForgotPasswordScreen } from './forgot-password-screen';

async function renderForgot(routes: Record<string, FakeRoute>, initialEmail = '') {
  const api = fakeApi(routes);
  const onBack = jest.fn();
  await renderApp(<ForgotPasswordScreen initialEmail={initialEmail} onBack={onBack} />, {
    services: createTestServices({ fetch: api.fetch }),
  });
  return { api, onBack };
}

describe('ForgotPasswordScreen', () => {
  it('checks the email with the shared schema before calling the API', async () => {
    const { api } = await renderForgot({});
    await fireEvent.changeText(screen.getByLabelText('Email'), 'not-an-email');
    await fireEvent.press(screen.getByRole('button', { name: 'Send link' }));
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('sends the link for the filled-in email and says how long it works', async () => {
    const { api, onBack } = await renderForgot(
      {
        'POST /v1/auth/password/forgot': () =>
          Response.json({ expiresInMinutes: 30 }, { status: 202 }),
      },
      'Asha@Example.com',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Send link' }));

    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(
      screen.getByText(
        'If an account uses asha@example.com, we have sent it a link to choose a new password. The link works for 30 minutes. Check your spam folder too.',
      ),
    ).toBeTruthy();
    expect(api.calls('POST /v1/auth/password/forgot')[0]?.body).toEqual({
      email: 'asha@example.com',
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Back to sign in' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('shows translated API errors', async () => {
    await renderForgot(
      { 'POST /v1/auth/password/forgot': () => apiError(503, 'auth.email_unavailable') },
      'asha@example.com',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Send link' }));
    expect(
      await screen.findByText('We could not send the email right now. Please try again shortly.'),
    ).toBeTruthy();
    expect(screen.queryByText('Check your email')).toBeNull();
  });
});
