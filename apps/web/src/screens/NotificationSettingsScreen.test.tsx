// @vitest-environment jsdom
import type { NotificationSettings, UpdateNotificationSettingsRequest } from '@bholtav/api-client';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@bholtav/validation';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, makeProfile, makeSession } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import { NotificationSettingsScreen } from './NotificationSettingsScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

function settingsApi() {
  let saved: NotificationSettings = structuredClone(DEFAULT_NOTIFICATION_SETTINGS);
  return fakeApi({
    'POST /v1/auth/refresh': () => Response.json(makeSession()),
    'GET /v1/me/profile': () => Response.json(makeProfile()),
    'GET /v1/me/notification-settings': () => Response.json(saved),
    'PUT /v1/me/notification-settings': async (request) => {
      const body = (await request.json()) as UpdateNotificationSettingsRequest;
      saved = {
        push: { ...saved.push, ...body.push },
        quietHours: body.quietHours ?? saved.quietHours,
      };
      return Response.json(saved);
    },
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('NotificationSettingsScreen', () => {
  it('sends only the changed push switch', async () => {
    const api = settingsApi();
    renderWithProviders(<NotificationSettingsScreen />, { fetch: api.fetch });
    const offers = await screen.findByRole<HTMLInputElement>('checkbox', { name: /^Offers/ });
    expect(offers.checked).toBe(true);
    expect(screen.getByText('Push notifications are sent to the Bhavbol mobile app.')).toBeTruthy();

    fireEvent.click(offers);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Notification settings saved.')).toBeTruthy();
    expect(api.callsTo('PUT', '/v1/me/notification-settings')[0]?.body).toEqual({
      push: { offers: false },
    });
    expect(offers.checked).toBe(false);
  });

  it('turns on quiet hours with the default window (22:00 to 08:00, Asia/Kolkata)', async () => {
    const api = settingsApi();
    renderWithProviders(<NotificationSettingsScreen />, { fetch: api.fetch });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Turn on quiet hours' }));
    expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('22:00');
    expect(screen.getByLabelText<HTMLInputElement>('To').value).toBe('08:00');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '07:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Notification settings saved.')).toBeTruthy();
    expect(api.callsTo('PUT', '/v1/me/notification-settings')[0]?.body).toEqual({
      quietHours: { enabled: true, startMinute: 1320, endMinute: 450, timezone: 'Asia/Kolkata' },
    });
  });
});
