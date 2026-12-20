import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { apiError, fakeApi, testSession, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp, TEST_DEVICE } from '@/test-utils/render-app';
import { OtpScreen } from './otp-screen';

const PHONE = '+919876543210';

async function renderOtp(routes: Record<string, FakeRoute>, resendAfterSeconds = 30) {
  const api = fakeApi(routes);
  const onChangeNumber = jest.fn();
  await renderApp(
    <OtpScreen
      phone={PHONE}
      resendAfterSeconds={resendAfterSeconds}
      onChangeNumber={onChangeNumber}
    />,
    { services: createTestServices({ fetch: api.fetch }) },
  );
  return { api, onChangeNumber };
}

async function advanceSeconds(seconds: number) {
  await act(() => {
    jest.advanceTimersByTime(seconds * 1000);
  });
}

describe('OtpScreen', () => {
  beforeEach(() => {
    // Fake the clock and timers (the countdown) but keep the microtask/IO queues real, which the
    // fetch Response bodies rely on.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows the formatted number', async () => {
    await renderOtp({});
    expect(screen.getByText('We sent a 6-digit code to +91 98765 43210.')).toBeTruthy();
  });

  it('counts down before a new code can be requested, then resends and restarts', async () => {
    const { api } = await renderOtp({
      'POST /v1/auth/otp/request': () =>
        Response.json({ expiresInSeconds: 300, resendAfterSeconds: 60 }, { status: 202 }),
    });

    expect(screen.getByText('Resend code in 30 s')).toBeTruthy();
    expect(screen.getByTestId('otp-resend')).toBeDisabled();

    await advanceSeconds(29);
    expect(screen.getByText('Resend code in 1 s')).toBeTruthy();

    await advanceSeconds(1);
    expect(screen.getByText('Resend code')).toBeTruthy();
    expect(screen.getByTestId('otp-resend')).toBeEnabled();

    await fireEvent.press(screen.getByTestId('otp-resend'));
    expect(await screen.findByText('A new code is on its way.')).toBeTruthy();
    expect(screen.getByText('Resend code in 60 s')).toBeTruthy();
    expect(api.calls('POST /v1/auth/otp/request')[0]?.body).toEqual({ phone: PHONE });
  });

  it('shows the rate-limit text and waits as long as the API asks on 429', async () => {
    await renderOtp(
      {
        'POST /v1/auth/otp/request': () =>
          apiError(429, 'rate_limit.exceeded', { retryAfterSeconds: 120 }),
      },
      0,
    );

    await fireEvent.press(screen.getByTestId('otp-resend'));
    expect(
      await screen.findByText('Too many attempts. Please wait a little and try again.'),
    ).toBeTruthy();
    expect(screen.getByText('Resend code in 120 s')).toBeTruthy();
  });

  it('validates the code before sending it', async () => {
    const { api } = await renderOtp({});
    await fireEvent.changeText(screen.getByLabelText('6-digit code'), '12');
    await fireEvent.press(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText('Enter the 6-digit code.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('verifies the code with the device info and signs in', async () => {
    const { api } = await renderOtp({
      'POST /v1/auth/otp/verify': () => Response.json(testSession({ profileComplete: false })),
    });
    await fireEvent.changeText(screen.getByLabelText('6-digit code'), '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('needs-profile')).toBeTruthy();
    expect(api.calls('POST /v1/auth/otp/verify')[0]?.body).toEqual({
      phone: PHONE,
      code: '123456',
      device: TEST_DEVICE,
    });
  });

  it('shows a translated error for a wrong code', async () => {
    await renderOtp({ 'POST /v1/auth/otp/verify': () => apiError(401, 'auth.otp_invalid') });
    await fireEvent.changeText(screen.getByLabelText('6-digit code'), '000000');
    await fireEvent.press(screen.getByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByText('This code is wrong. Check the SMS and try again.'),
    ).toBeTruthy();
    expect(screen.getByTestId('auth-status')).toHaveTextContent('signed-out');
  });

  it('goes back to change the number', async () => {
    const { onChangeNumber } = await renderOtp({});
    await fireEvent.press(screen.getByRole('button', { name: 'Change number' }));
    expect(onChangeNumber).toHaveBeenCalled();
  });
});
