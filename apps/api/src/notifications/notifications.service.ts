import { Injectable, Logger } from '@nestjs/common';
import type { Notification as NotificationRow, Tx } from '@bholtav/db';
import {
  type MarkNotificationsReadRequest,
  type Notification,
  notificationSchema,
  type NotificationsPage,
  type NotificationsQuery,
  type UnreadCount,
  ValidationMessage,
} from '@bholtav/validation';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { NotificationSettingsService } from './notification-settings.service.js';
import { NOTIFICATION_WRITE_LIMIT } from './notifications.constants.js';
import { NotificationsRepository } from './notifications.repository.js';

/**
 * An alert as the clients get it, or undefined if its stored `data` does not match its type (a
 * worker bug: such an alert is left out rather than failing the whole list).
 */
export function toNotification(row: NotificationRow): Notification | undefined {
  const parsed = notificationSchema.safeParse({
    id: row.id,
    type: row.type,
    data: row.data,
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  });
  return parsed.success ? parsed.data : undefined;
}

/**
 * In-app alerts (notification center): saved search matches and price drops (Step 13), offer
 * updates and order updates (Step 16; orders from Step 17), written by the worker, which also
 * sends the pushes for the same rows. Chat messages are push only (user decision). The clients
 * render each alert from `type` and `data` with their own texts. Only the caller's own alerts are
 * ever read or changed.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly limiter: RateLimiter,
    private readonly settings: NotificationSettingsService,
  ) {}

  async list(userId: string, query: NotificationsQuery): Promise<NotificationsPage> {
    let after: TimeKeyset | null = null;
    if (query.cursor !== undefined) {
      after = timeKeysetCursor.decode(query.cursor);
      if (after === null) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
    }
    const [rows, unreadCount] = await Promise.all([
      this.repository.page(userId, after, query.limit + 1),
      this.repository.unreadCount(userId),
    ]);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.flatMap(({ row }) => {
        const notification = toNotification(row);
        if (notification === undefined) {
          this.logger.warn(`Notification ${row.id} (${row.type}) has invalid data; left out`);
          return [];
        }
        return [notification];
      }),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.row.id })
          : null,
      unreadCount,
    };
  }

  async unreadCount(userId: string): Promise<UnreadCount> {
    return { unreadCount: await this.repository.unreadCount(userId) };
  }

  /** Marks the given alerts read, or all of them. Other users' alert IDs change nothing. */
  async markRead(userId: string, input: MarkNotificationsReadRequest): Promise<void> {
    await this.limiter.consume('user:notification-write', userId, NOTIFICATION_WRITE_LIMIT);
    await this.repository.markRead(userId, input.all === true ? undefined : input.ids);
  }

  /** Account deletion, in its transaction: the alerts and the push settings (Step 16). */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await this.repository.deleteAllOf(tx, userId);
    await this.settings.deleteOf(tx, userId);
  }
}
