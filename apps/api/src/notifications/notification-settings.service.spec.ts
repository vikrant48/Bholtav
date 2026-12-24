import type { NotificationSettingsRow } from '@bholtav/db';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@bholtav/validation';
import type { AuthContext } from '../auth/auth.types.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { NotificationSettingsRepository } from './notification-settings.repository.js';
import {
  NotificationSettingsService,
  toNotificationSettings,
} from './notification-settings.service.js';
import type { PushTokensRepository } from './push-tokens.repository.js';
import { PushTokensService } from './push-tokens.service.js';

const USER = '0193f1a2-0000-7000-8000-000000000b01';
const DEVICE = '0193f1a2-0000-7000-8000-000000000e01';
const TOKEN = 'ExponentPushToken[abc123]';

function storedRow(overrides: Partial<NotificationSettingsRow> = {}): NotificationSettingsRow {
  return {
    userId: USER,
    pushMessages: true,
    pushOffers: true,
    pushSavedSearches: true,
    pushPriceDrops: true,
    pushOrders: true,
    pushListings: true,
    quietHoursEnabled: false,
    quietStartMinute: 1320,
    quietEndMinute: 480,
    timezone: 'Asia/Kolkata',
    updatedAt: new Date('2026-12-23T10:00:00.000Z'),
    ...overrides,
  };
}

describe('NotificationSettingsService', () => {
  function setup(current: NotificationSettingsRow | undefined) {
    const tx = {};
    const repository = {
      find: vi.fn().mockResolvedValue(current),
      lockOrCreate: vi.fn().mockResolvedValue(current ?? storedRow()),
      update: vi.fn((_tx: unknown, userId: string, values: Partial<NotificationSettingsRow>) =>
        Promise.resolve(storedRow({ userId, ...values })),
      ),
      primary: {
        transaction: vi.fn((work: (t: unknown) => Promise<unknown>) => work(tx)),
      },
    };
    const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
    const service = new NotificationSettingsService(
      repository as unknown as NotificationSettingsRepository,
      limiter as unknown as RateLimiter,
    );
    return { service, repository, limiter };
  }

  it('returns the defaults when the user never changed anything', async () => {
    const { service } = setup(undefined);
    expect(await service.get(USER)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(toNotificationSettings(undefined).quietHours).toEqual({
      enabled: false,
      startMinute: 1320,
      endMinute: 480,
      timezone: 'Asia/Kolkata',
    });
  });

  it('applies a partial change and keeps the other fields', async () => {
    const { service, repository, limiter } = setup(storedRow({ pushOffers: false }));
    const result = await service.update(USER, { push: { messages: false } });
    expect(result.push).toEqual({
      messages: false,
      offers: false,
      savedSearches: true,
      priceDrops: true,
      orders: true,
      listings: true,
    });
    expect(result.quietHours.enabled).toBe(false);
    expect(limiter.consume).toHaveBeenCalledOnce();

    const quietHours = { enabled: true, startMinute: 1380, endMinute: 420, timezone: 'Asia/Dubai' };
    const changed = await service.update(USER, { quietHours });
    expect(changed.quietHours).toEqual(quietHours);
    expect(repository.update).toHaveBeenLastCalledWith(
      expect.anything(),
      USER,
      expect.objectContaining({
        quietHoursEnabled: true,
        timezone: 'Asia/Dubai',
        pushOffers: false,
      }),
    );
  });
});

describe('PushTokensService', () => {
  const auth = { userId: USER, deviceId: DEVICE } as unknown as AuthContext;

  function setup(set: PushTokensRepository['set']) {
    const repository = { set: vi.fn(set), clear: vi.fn().mockResolvedValue(undefined) };
    const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
    const service = new PushTokensService(
      repository as unknown as PushTokensRepository,
      limiter as unknown as RateLimiter,
    );
    return { service, repository, limiter };
  }

  it('registers the token on the caller’s current device', async () => {
    const { service, repository, limiter } = setup(() => Promise.resolve(true));
    await service.register(auth, TOKEN);
    expect(repository.set).toHaveBeenCalledWith(USER, DEVICE, TOKEN);
    expect(limiter.consume).toHaveBeenCalledOnce();
  });

  it('answers 404 notification.device_not_found for a signed-out device', async () => {
    const { service } = setup(() => Promise.resolve(false));
    await expect(service.register(auth, TOKEN)).rejects.toMatchObject({
      status: 404,
      message: 'notification.device_not_found',
    });
  });

  it('tries again once when another device took the token at the same moment', async () => {
    let calls = 0;
    const { service, repository } = setup(() => {
      calls += 1;
      if (calls === 1) {
        return Promise.reject(
          new Error('insert failed', {
            cause: { code: '23505', constraint: 'devices_active_push_token_key' },
          }),
        );
      }
      return Promise.resolve(true);
    });
    await service.register(auth, TOKEN);
    expect(repository.set).toHaveBeenCalledTimes(2);
  });

  it('unregisters only the current device', async () => {
    const { service, repository } = setup(() => Promise.resolve(true));
    await service.unregister(auth);
    expect(repository.clear).toHaveBeenCalledWith(USER, DEVICE);
  });
});
