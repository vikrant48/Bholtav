import { Inject, Injectable, Logger } from '@nestjs/common';
import { type PushContent, renderPush } from '@bholtav/i18n';
import {
  conversationPath,
  isPushCategoryEnabled,
  isWithinQuietHours,
  notificationCategoryOf,
  notificationPath,
  type PushData,
  pushChannelOf,
  type PushType,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { QueueService } from '../queue/queue.service.js';
import {
  DEVICE_NOT_REGISTERED,
  type ExpoPushMessage,
  PUSH_TRANSPORT,
  type PushTransport,
  tokenHint,
} from './expo-push.client.js';
import { CHECK_RECEIPTS_JOB, PUSH_RECEIPTS_QUEUE } from './notification-queues.js';
import { NotificationsRepository } from './notifications.repository.js';
import { PushRateLimiter } from './push-limits.js';

/** One push to all of a user's devices. JSON only: it is stored as a BullMQ job. */
export interface PushJobData {
  readonly userId: string;
  readonly content: PushContent;
  /** The notification center row (not for chat pushes). */
  readonly notificationId?: string;
  /** The chat of a chat push (offer contents carry their own). */
  readonly conversationId?: string;
  /** Unread notification center rows (iOS badge). */
  readonly badge?: number;
}

/** Tickets whose receipts are read later. */
export interface PushReceiptsJobData {
  readonly tickets: readonly { readonly ticketId: string; readonly deviceId: string }[];
  /** ISO time of sending: a token registered later is never removed for these receipts. */
  readonly sentAt: string;
}

export type PushOutcome =
  | { readonly sent: number; readonly failed: number }
  | {
      readonly skipped:
        'no_recipient' | 'category_off' | 'quiet_hours' | 'no_devices' | 'rate_limited';
    };

/** Always pushed, whatever the hourly cap: a deal and order updates need action. */
const CAP_EXEMPT: ReadonlySet<PushType> = new Set<PushType>(['offer.accepted', 'order.updated']);

/** The in-app path a push opens, and its conversation (so the app can hide it inside that chat). */
export function pushData(job: PushJobData): PushData {
  const { content } = job;
  if (content.type === 'chat.message') {
    return {
      type: content.type,
      url: job.conversationId === undefined ? '/chats' : conversationPath(job.conversationId),
      ...(job.conversationId === undefined ? {} : { conversationId: job.conversationId }),
    };
  }
  const conversationId = 'conversationId' in content.data ? content.data.conversationId : undefined;
  return {
    type: content.type,
    url: notificationPath(content),
    ...(job.notificationId === undefined ? {} : { notificationId: job.notificationId }),
    ...(conversationId === undefined ? {} : { conversationId }),
  };
}

/**
 * Sends push notifications through Expo (Step 16), after the recipient's settings: the category
 * switch, quiet hours (not sent at all, not delayed: user decision) and the hourly cap. Texts are
 * rendered here in the recipient's language. Dead tokens are removed at once (tickets) or when
 * the receipts are read (`push-receipts`, PUSH_RECEIPT_DELAY_MINUTES later).
 *
 * Never logs a whole token or a message text.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger('Push');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PUSH_TRANSPORT) private readonly transport: PushTransport,
    private readonly repository: NotificationsRepository,
    private readonly limiter: PushRateLimiter,
    private readonly queues: QueueService,
  ) {}

  /**
   * `firstAttempt`: false for a job retry, which must not count against the hourly cap again.
   * Transport failures are thrown (`PushTransportError`): the job retries when they are retryable.
   */
  async send(
    job: PushJobData,
    options: { readonly firstAttempt?: boolean; readonly now?: Date } = {},
  ): Promise<PushOutcome> {
    const now = options.now ?? new Date();
    const recipient = await this.repository.recipient(job.userId);
    if (recipient === undefined || !recipient.active) return { skipped: 'no_recipient' };
    const type = job.content.type;
    const category = notificationCategoryOf(type);
    if (!isPushCategoryEnabled(recipient.settings, category)) return { skipped: 'category_off' };
    if (isWithinQuietHours(now, recipient.settings.quietHours)) return { skipped: 'quiet_hours' };
    const devices = await this.repository.pushDevices(job.userId);
    if (devices.length === 0) return { skipped: 'no_devices' };
    if (!CAP_EXEMPT.has(type) && options.firstAttempt !== false) {
      if (!(await this.limiter.consume(job.userId, now.getTime()))) {
        return { skipped: 'rate_limited' };
      }
    }

    const { title, body } = renderPush(recipient.language ?? 'en', job.content);
    const data = pushData(job);
    const messages: ExpoPushMessage[] = devices.map((device) => ({
      to: device.token,
      title,
      body,
      data,
      sound: 'default',
      priority: category === 'messages' || category === 'offers' ? 'high' : 'normal',
      channelId: pushChannelOf(category),
      ...(job.badge === undefined ? {} : { badge: job.badge }),
    }));
    // Expo's API has no collapse key: chat pushes are batched (ChatPushService), and the mobile
    // app can replace an older push of the same chat itself (data.conversationId).
    const tickets = await this.transport.send(messages);

    const accepted: { ticketId: string; deviceId: string }[] = [];
    let failed = 0;
    for (const [index, device] of devices.entries()) {
      const ticket = tickets[index];
      if (ticket === undefined) continue;
      if (ticket.status === 'ok') {
        accepted.push({ ticketId: ticket.id, deviceId: device.id });
        continue;
      }
      failed += 1;
      const code = ticket.details?.error ?? 'unknown';
      if (code === DEVICE_NOT_REGISTERED) {
        await this.repository.clearPushToken(device.id, device.token);
      } else {
        this.logger.warn(`Push to ${tokenHint(device.token)} refused: ${code}`);
      }
    }
    if (accepted.length > 0) {
      const receipts: PushReceiptsJobData = { tickets: accepted, sentAt: now.toISOString() };
      await this.queues.queue(PUSH_RECEIPTS_QUEUE).add(CHECK_RECEIPTS_JOB, receipts, {
        delay: this.env.PUSH_RECEIPT_DELAY_MINUTES * 60_000,
        jobId: `receipts-${accepted[0]?.ticketId ?? String(now.getTime())}`,
      });
    }
    return { sent: accepted.length, failed };
  }

  /** Reads the receipts of sent pushes; removes the tokens of uninstalled apps. */
  async checkReceipts(job: PushReceiptsJobData): Promise<{ checked: number; removed: number }> {
    const receipts = await this.transport.getReceipts(job.tickets.map((ticket) => ticket.ticketId));
    const sentAt = new Date(job.sentAt);
    let removed = 0;
    for (const ticket of job.tickets) {
      const receipt = receipts.get(ticket.ticketId);
      if (receipt === undefined || receipt.status === 'ok') continue;
      const code = receipt.details?.error ?? 'unknown';
      if (code === DEVICE_NOT_REGISTERED) {
        await this.repository.clearPushTokenRegisteredBefore(ticket.deviceId, sentAt);
        removed += 1;
      } else {
        this.logger.warn(`Push receipt error for device ${ticket.deviceId}: ${code}`);
      }
    }
    return { checked: receipts.size, removed };
  }
}
