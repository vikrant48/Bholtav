// @vitest-environment jsdom
import { hi } from '@bholtav/i18n';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OTP_FLOW_KEY, readOtpFlow, saveOtpFlow } from '@/lib/auth/otp-flow';
import { apiError, fakeApi, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { OtpScreen } from './OtpScreen';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/login/otp' }));

const START = Date.parse('2026-12-20T10:00:00.000Z');
const PHONE = '+919876543210';

/** Moves the fake clock, then lets pending work (fake API responses, re-renders) finish. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      // setImmediate is not faked: a real macrotask lets response bodies stream in.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

function signedOutApi(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers({
    now: START,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  sessionStorage.clear();
  localStorage.clear();
  saveOtpFlow({ phone: PHONE, resendAvailableAt: START + 30_000 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('OtpScreen', () => {
  it('shows the number and a live resend countdown, then resends and restarts the timer', async () => {
    const api = signedOutApi({
      'POST /v1/auth/otp/request': () =>
        Response.json({ expiresInSeconds: 300, resendAfterSeconds: 45 }, { status: 202 }),
    });
    renderWithProviders(<OtpScreen next={null} />, { fetch: api.fetch });
    await advance(0);

    expect(screen.getByText('We sent a 6-digit code to +91 98765 43210.')).toBeTruthy();
    const resend = () => screen.getByRole('button', { name: /Resend code/ });
    expect(resend().textContent).toBe('Resend code in 30 s');
    expect((resend() as HTMLButtonElement).disabled).toBe(true);

    await advance(10_000);
    expect(resend().textContent).toBe('Resend code in 20 s');

    await advance(20_000);
    expect(resend().textContent).toBe('Resend code');
    expect((resend() as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(resend());
    await advance(0);

    expect(api.callsTo('POST', '/v1/auth/otp/request')[0]?.body).toEqual({ phone: PHONE });
    expect(screen.getByText('A new code is on its way.')).toBeTruthy();
    expect(resend().textContent).toBe('Resend code in 45 s');
    expect(readOtpFlow()?.resendAvailableAt).toBe(Date.now() + 45_000);
  });

  it('shows the rate-limit text on 429 and waits as long as the API says', async () => {
    saveOtpFlow({ phone: PHONE, resendAvailableAt: START });
    const api = signedOutApi({
      'POST /v1/auth/otp/request': () =>
        apiError(429, 'rate_limit.exceeded', { retryAfterSeconds: 120 }),
    });
    renderWithProviders(<OtpScreen next={null} />, { fetch: api.fetch });
    await advance(0);

    fireEvent.click(screen.getByRole('button', { name: 'Resend code' }));
    await advance(0);

    expect(screen.getByRole('alert').textContent).toBe(
      'Too many attempts. Please wait a little and try again.',
    );
    expect(screen.getByRole('button', { name: /Resend code/ }).textContent).toBe(
      'Resend code in 120 s',
    );
  });

  it('validates the code, then verifies it with the phone and this browser', async () => {
    const api = signedOutApi({
      'POST /v1/auth/otp/verify': () => Response.json(makeSession({ profileComplete: false })),
    });
    const { auth } = renderWithProviders(<OtpScreen next={null} />, { fetch: api.fetch });
    await advance(0);
    const input = screen.getByLabelText('6-digit code');

    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await advance(0);
    expect(screen.getByText('Enter the 6-digit code.')).toBeTruthy();
    expect(api.callsTo('POST', '/v1/auth/otp/verify')).toHaveLength(0);

    fireEvent.change(input, { target: { value: '12a3456' } });
    expect((input as HTMLInputElement).value).toBe('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await advance(0);

    const body = api.callsTo('POST', '/v1/auth/otp/verify')[0]?.body as {
      phone: string;
      code: string;
      device: { platform: string; installationId: string };
    };
    expect(body.phone).toBe(PHONE);
    expect(body.code).toBe('123456');
    expect(body.device.platform).toBe('web');
    expect(body.device.installationId).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(auth().status).toBe('needs-profile');
    expect(sessionStorage.getItem(OTP_FLOW_KEY)).toBeNull();
  });

  it('shows a translated API error for a wrong code', async () => {
    const api = signedOutApi({
      'POST /v1/auth/otp/verify': () => apiError(401, 'auth.otp_invalid'),
    });
    renderWithProviders(<OtpScreen next={null} />, { fetch: api.fetch, language: 'hi' });
    await advance(0);
    const input = screen.getByLabelText(hi['auth.otp.label']);
    fireEvent.change(input, { target: { value: '654321' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await advance(0);
    await advance(0);
    expect(screen.getByRole('alert').textContent).toBe(hi['auth.otp_invalid']);
  });

  it('goes back to the number step when there is no code request in progress', async () => {
    sessionStorage.clear();
    renderWithProviders(<OtpScreen next="/sell" />, { fetch: signedOutApi().fetch });
    await advance(0);
    expect(router.replace).toHaveBeenCalledWith('/login/phone?next=%2Fsell');
  });
});
