import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { apiError, fakeApi, type FakeRoute } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { PhoneScreen } from './phone-screen';

async function renderPhone(routes: Record<string, FakeRoute>) {
  const api = fakeApi(routes);
  const onCodeSent = jest.fn();
  await renderApp(<PhoneScreen onCodeSent={onCodeSent} onBack={jest.fn()} />, {
    services: createTestServices({ fetch: api.fetch }),
  });
  return { api, onCodeSent };
}

describe('PhoneScreen', () => {
  it('rejects an invalid number without calling the API', async () => {
    const { api } = await renderPhone({});
    await fireEvent.changeText(screen.getByLabelText('Mobile number'), '12345');
    await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
    expect(screen.getByText('Enter a valid 10-digit Indian mobile number.')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('sends the normalised number and moves on to the code', async () => {
    const { api, onCodeSent } = await renderPhone({
      'POST /v1/auth/otp/request': () =>
        Response.json({ expiresInSeconds: 300, resendAfterSeconds: 30 }, { status: 202 }),
    });
    await fireEvent.changeText(screen.getByLabelText('Mobile number'), '98765 43210');
    await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));

    await waitFor(() => {
      expect(onCodeSent).toHaveBeenCalledWith('+919876543210', 30);
    });
    expect(api.calls('POST /v1/auth/otp/request')[0]?.body).toEqual({ phone: '+919876543210' });
  });

  it('shows translated API errors', async () => {
    const { onCodeSent } = await renderPhone({
      'POST /v1/auth/otp/request': () => apiError(503, 'auth.sms_unavailable'),
    });
    await fireEvent.changeText(screen.getByLabelText('Mobile number'), '9876543210');
    await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
    expect(
      await screen.findByText('We could not send the SMS right now. Please try again shortly.'),
    ).toBeTruthy();
    expect(onCodeSent).not.toHaveBeenCalled();
  });
});
