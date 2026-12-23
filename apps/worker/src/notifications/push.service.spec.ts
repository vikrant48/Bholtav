import { randomUUID } from 'node:crypto';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationContent,
  type NotificationSettings,
} from '@bholtav/validation';
import type { Env } from '../config/env.js';
import type { QueueService } from '../queue/queue.service.js';
import type { ExpoPushMessage, ExpoPushTicket, PushTransport } from './expo-push.client.js';
import type { NotificationsRepository, PushRecipient } from './notifications.repository.js';
import type { PushRateLimiter } from './push-limits.js';
import { type PushJobData, PushService } from './push.service.js';

const env = { PUSH_RECEIPT_DELAY_MINUTES: 15 } as Env;
const USER = randomUUID();

const priceDrop: NotificationContent = {
  type: 'favorite.price_drop',
  data: {
    listingId: randomUUID(),
    listingTitle: 'iPhone 13',
    previousPricePaise: 4_000_000,
    pricePaise: 3_500_000,
  },
};

function settings(overrides: Partial<NotificationSettings> = {}): NotificationSettings {
  return { ...DEFAULT_NOTIFICATION_SETTINGS, ...overrides };
}

function setup(
  options: {
    recipient?: PushRecipient;
    tickets?: ExpoPushTicket[];
    allowed?: boolean;
  } = {},
) {
  const devices = [
    { id: 'device-1', token: 'ExponentPushToken[aaaa]' },
    { id: 'device-2', token: 'ExponentPushToken[bbbb]' },
  ];
  const repository = {
    recipient: vi
      .fn()
      .mockResolvedValue(
        options.recipient ?? { active: true, language: 'hi', settings: settings() },
      ),
    pushDevices: vi.fn().mockResolvedValue(devices),
    clearPushToken: vi.fn().mockResolvedValue(undefined),
  };
  const sent: ExpoPushMessage[][] = [];
  const transport: PushTransport = {
    send: (messages) => {
      sent.push([...messages]);
      return Promise.resolve(
        options.tickets ?? messages.map((_, i) => ({ status: 'ok' as const, id: `t${String(i)}` })),
      );
    },
    getReceipts: () => Promise.resolve(new Map()),
  };
  const limiter = { consume: vi.fn().mockResolvedValue(options.allowed ?? true) };
  const add = vi.fn().mockResolvedValue(undefined);
  const queues = { queue: () => ({ add }) };
  const service = new PushService(
    env,
    transport,
    repository as unknown as NotificationsRepository,
    limiter as unknown as PushRateLimiter,
    queues as unknown as QueueService,
  );
  return { service, repository, sent, limiter, add };
}

const job: PushJobData = {
  userId: USER,
  content: priceDrop,
  notificationId: randomUUID(),
  badge: 3,
};

describe('PushService.send', () => {
  it('renders the push in the recipient language and sends it to every device', async () => {
    const { service, sent, add } = setup();

    expect(await service.send(job)).toEqual({ sent: 2, failed: 0 });

    const [messages] = sent;
    expect(messages).toHaveLength(2);
    expect(messages?.[0]).toMatchObject({
      to: 'ExponentPushToken[aaaa]',
      channelId: 'alerts',
      priority: 'normal',
      sound: 'default',
      badge: 3,
      data: { type: 'favorite.price_drop', notificationId: job.notificationId },
    });
    expect(messages?.[0]?.data.url).toMatch(/^\/item\//);
    expect(messages?.[0]?.body).toContain('iPhone 13');
    // Receipts are checked later.
    expect(add).toHaveBeenCalledWith(
      'check-receipts',
      expect.objectContaining({
        tickets: [
          { ticketId: 't0', deviceId: 'device-1' },
          { ticketId: 't1', deviceId: 'device-2' },
        ],
      }),
      expect.objectContaining({ delay: 15 * 60_000 }),
    );
  });

  it('skips a category the user switched off', async () => {
    const off = settings({ push: { ...DEFAULT_NOTIFICATION_SETTINGS.push, priceDrops: false } });
    const { service, sent } = setup({
      recipient: { active: true, language: 'en', settings: off },
    });
    expect(await service.send(job)).toEqual({ skipped: 'category_off' });
    expect(sent).toEqual([]);
  });

  it('drops pushes during quiet hours (not delayed)', async () => {
    const quiet = settings({
      quietHours: {
        enabled: true,
        startMinute: 22 * 60,
        endMinute: 8 * 60,
        timezone: 'Asia/Kolkata',
      },
    });
    const { service, sent } = setup({
      recipient: { active: true, language: 'en', settings: quiet },
    });
    // 23:30 in India.
    const now = new Date('2026-12-23T18:00:00Z');
    expect(await service.send(job, { now })).toEqual({ skipped: 'quiet_hours' });
    expect(sent).toEqual([]);
  });

  it('respects the hourly cap, except for deals', async () => {
    const { service, sent, limiter } = setup({ allowed: false });
    expect(await service.send(job)).toEqual({ skipped: 'rate_limited' });
    expect(sent).toEqual([]);

    const deal: PushJobData = {
      userId: USER,
      content: {
        type: 'offer.accepted',
        data: {
          negotiationId: randomUUID(),
          conversationId: randomUUID(),
          listingId: randomUUID(),
          listingTitle: 'Sofa',
          role: 'buyer',
          pricePaise: 1_000_000,
        },
      },
    };
    limiter.consume.mockClear();
    expect(await service.send(deal)).toEqual({ sent: 2, failed: 0 });
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(sent[0]?.[0]).toMatchObject({ channelId: 'offers', priority: 'high' });
  });

  it('removes a token Expo reports as not registered', async () => {
    const { service, repository } = setup({
      tickets: [
        { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
        { status: 'ok', id: 't1' },
      ],
    });
    expect(await service.send(job)).toEqual({ sent: 1, failed: 1 });
    expect(repository.clearPushToken).toHaveBeenCalledWith('device-1', 'ExponentPushToken[aaaa]');
    expect(repository.clearPushToken).toHaveBeenCalledTimes(1);
  });
});
