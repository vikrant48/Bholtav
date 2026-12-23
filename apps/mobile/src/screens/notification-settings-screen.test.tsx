import { describe, expect, it, jest } from '@jest/globals';
import type { NotificationSettings, UpdateNotificationSettingsRequest } from '@bholtav/api-client';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@bholtav/validation';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { PushPermission, PushPlatform } from '@/lib/notifications/push-platform';
import { fakeApi, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { NotificationSettingsScreen } from './notification-settings-screen';

/** A fake phone notification system (test code only). */
function fakePushPlatform(permission: PushPermission) {
  const openSettings = jest.fn<() => Promise<void>>(() => Promise.resolve());
  const platform: PushPlatform = {
    getPermission: () => Promise.resolve(permission),
    requestPermission: () => Promise.resolve(permission),
    getToken: () => Promise.resolve(null),
    onTokenChange: () => () => undefined,
    onTap: () => () => undefined,
    takeInitialTap: () => null,
    setForegroundFilter: () => () => undefined,
    setupChannels: () => Promise.resolve(),
    setBadge: () => Promise.resolve(),
    openSettings,
  };
  return { platform, openSettings };
}

async function renderSettings(options: { push?: PushPlatform } = {}) {
  let current: NotificationSettings = {
    push: { ...DEFAULT_NOTIFICATION_SETTINGS.push },
    quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours },
  };
  const api = fakeApi({
    'GET /v1/me/notification-settings': () => Response.json(current),
    'PUT /v1/me/notification-settings': (body) => {
      const change = body as UpdateNotificationSettingsRequest;
      current = {
        push: { ...current.push, ...change.push },
        quietHours: change.quietHours ?? current.quietHours,
      };
      return Response.json(current);
    },
  });
  const services = createTestServices({
    fetch: api.fetch,
    ...(options.push === undefined ? {} : { push: options.push }),
  });
  await services.manager.setSession(testSession());
  await renderApp(<NotificationSettingsScreen />, { services });
  return { api };
}

describe('NotificationSettingsScreen', () => {
  it('saves a push switch as a partial update', async () => {
    const { api } = await renderSettings();
    const offers = await screen.findByRole('switch', { name: 'Offers' });
    await fireEvent(offers, 'valueChange', false);
    await waitFor(() => {
      expect(api.calls('PUT /v1/me/notification-settings')).toHaveLength(1);
    });
    expect(api.calls('PUT /v1/me/notification-settings')[0]?.body).toEqual({
      push: { offers: false },
    });
  });

  it('turns quiet hours on with the default window and shows the times', async () => {
    const { api } = await renderSettings();
    await fireEvent(
      await screen.findByRole('switch', { name: 'Turn on quiet hours' }),
      'valueChange',
      true,
    );
    await waitFor(() => {
      expect(api.calls('PUT /v1/me/notification-settings')[0]?.body).toEqual({
        quietHours: { enabled: true, startMinute: 1320, endMinute: 480, timezone: 'Asia/Kolkata' },
      });
    });
    expect(await screen.findByText('Asia/Kolkata')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'From' })).toBeTruthy();
  });

  it('offers the phone settings when notifications are refused', async () => {
    const { platform, openSettings } = fakePushPlatform({ status: 'denied', canAskAgain: false });
    await renderSettings({ push: platform });
    await fireEvent.press(await screen.findByRole('button', { name: 'Open settings' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });
});
