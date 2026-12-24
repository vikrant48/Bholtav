// Integration test (Step 16): needs the PostgreSQL and Redis from docker-compose.yml. Push tokens,
// notification settings and offer alerts in the notification center. The worker writes the alerts
// and sends the pushes; here alerts are inserted directly.
import { randomUUID } from 'node:crypto';
import { devices, eq, notifications, notificationSettings } from '@bholtav/db';
import type { AuthSession, NotificationSettings, NotificationsPage } from '@bholtav/validation';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('push-notifications-test', '83600');

beforeAll(async () => {
  await harness.start();
});

afterAll(async () => {
  await harness.stop();
});

const TOKEN = 'ExponentPushToken[e2e-token-1]';

const putToken = (session: AuthSession, payload: Record<string, unknown>) =>
  harness.app.inject({
    method: 'PUT',
    url: '/v1/me/devices/current/push-token',
    headers: authHeader(session),
    payload,
  });

async function deviceOf(userId: string) {
  const [device] = await harness.db.primary
    .select()
    .from(devices)
    .where(eq(devices.userId, userId));
  if (device === undefined) throw new Error('no device');
  return device;
}

describe('/v1/me/devices/current/push-token', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({
      method: 'PUT',
      url: '/v1/me/devices/current/push-token',
      payload: { token: TOKEN },
    });
    expect(response.statusCode).toBe(401);
  });

  it('registers the token on the current device and moves it from another account', async () => {
    const first = await harness.signIn();
    const second = await harness.signIn();

    expect((await putToken(first, { token: TOKEN })).statusCode).toBe(204);
    expect((await deviceOf(first.user.id)).pushToken).toBe(TOKEN);

    // The same installation now signed in to another account: the token follows it.
    expect((await putToken(second, { token: TOKEN })).statusCode).toBe(204);
    expect((await deviceOf(second.user.id)).pushToken).toBe(TOKEN);
    expect((await deviceOf(first.user.id)).pushToken).toBeNull();

    const removed = await harness.app.inject({
      method: 'DELETE',
      url: '/v1/me/devices/current/push-token',
      headers: authHeader(second),
    });
    expect(removed.statusCode).toBe(204);
    expect((await deviceOf(second.user.id)).pushToken).toBeNull();
  });

  it('refuses something that is not an Expo push token', async () => {
    const user = await harness.signIn();
    expect((await putToken(user, { token: 'not-a-token' })).statusCode).toBe(400);
    expect((await putToken(user, {})).statusCode).toBe(400);
  });
});

describe('/v1/me/notification-settings', () => {
  const get = async (session: AuthSession): Promise<NotificationSettings> => {
    const response = await harness.app.inject({
      method: 'GET',
      url: '/v1/me/notification-settings',
      headers: authHeader(session),
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<NotificationSettings>();
  };
  const put = (session: AuthSession, payload: Record<string, unknown>) =>
    harness.app.inject({
      method: 'PUT',
      url: '/v1/me/notification-settings',
      headers: authHeader(session),
      payload,
    });

  it('returns the defaults, then saves a partial change', async () => {
    const user = await harness.signIn();
    expect(await get(user)).toEqual({
      push: {
        messages: true,
        offers: true,
        savedSearches: true,
        priceDrops: true,
        orders: true,
        listings: true,
      },
      quietHours: { enabled: false, startMinute: 1320, endMinute: 480, timezone: 'Asia/Kolkata' },
    });

    const changed = await put(user, { push: { offers: false } });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<NotificationSettings>().push.offers).toBe(false);

    const quiet = await put(user, {
      quietHours: { enabled: true, startMinute: 1380, endMinute: 420, timezone: 'Asia/Kolkata' },
    });
    expect(quiet.statusCode).toBe(200);
    const saved = await get(user);
    expect(saved.push.offers).toBe(false);
    expect(saved.quietHours).toMatchObject({ enabled: true, startMinute: 1380 });

    const [row] = await harness.db.primary
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, user.user.id));
    expect(row?.pushOffers).toBe(false);
  });

  it('refuses invalid settings', async () => {
    const user = await harness.signIn();
    const sameStartEnd = {
      enabled: true,
      startMinute: 60,
      endMinute: 60,
      timezone: 'Asia/Kolkata',
    };
    const badZone = { enabled: true, startMinute: 60, endMinute: 120, timezone: 'Mars/Base' };
    expect((await put(user, { quietHours: sameStartEnd })).statusCode).toBe(400);
    expect((await put(user, { quietHours: badZone })).statusCode).toBe(400);
    expect((await put(user, { push: { unknown: true } })).statusCode).toBe(400);
    expect((await put(user, { push: { offers: 'no' } })).statusCode).toBe(400);
  });
});

describe('notification center with offer alerts', () => {
  it('lists an offer alert with its data', async () => {
    const seller = await harness.signIn();
    const data = {
      negotiationId: randomUUID(),
      conversationId: randomUUID(),
      listingId: randomUUID(),
      listingTitle: 'Pixel 7',
      role: 'seller' as const,
      minPaise: 1_000_000,
      maxPaise: 1_200_000,
    };
    await harness.db.primary
      .insert(notifications)
      .values({ userId: seller.user.id, type: 'offer.received', data });

    const response = await harness.app.inject({
      method: 'GET',
      url: '/v1/me/notifications',
      headers: authHeader(seller),
    });
    expect(response.statusCode, response.body).toBe(200);
    const page = response.json<NotificationsPage>();
    expect(page.unreadCount).toBe(1);
    expect(page.items[0]).toMatchObject({ type: 'offer.received', data, readAt: null });
  });
});
