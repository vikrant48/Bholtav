import { Injectable } from '@nestjs/common';
import { ChatEmitter } from '../chat/chat-emitter.js';
import { QueueService } from '../queue/queue.service.js';
import { PUSH_NOTIFICATIONS_QUEUE, SEND_PUSH_JOB } from './notification-queues.js';
import {
  type NewCenterNotification,
  NotificationsRepository,
  type SavedCenterNotification,
} from './notifications.repository.js';
import type { PushJobData } from './push.service.js';

/**
 * The single entry point of notification center notifications (Step 16): the row (written here,
 * or already written by the caller in its own transaction, like the Step 13 alerts), the live
 * `notification:created` event with the new unread count, and one push job per row (deduplicated
 * by row ID, so a retried caller never pushes twice). Chat messages are push only and go through
 * `ChatPushService`; order updates (Step 17) come from `OrderPushService`.
 */
@Injectable()
export class NotificationDispatcher {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly emitter: ChatEmitter,
    private readonly queues: QueueService,
  ) {}

  /** Writes the rows (each once per `dedupeKey`), then announces and pushes them. */
  async notify(rows: readonly NewCenterNotification[]): Promise<SavedCenterNotification[]> {
    const saved = await this.repository.insertOnce(rows);
    await this.notifySaved(saved);
    return saved;
  }

  /**
   * Announces and pushes rows that are already committed. Call it after the commit: apps refetch
   * the list on `notification:created`.
   */
  async notifySaved(rows: readonly SavedCenterNotification[]): Promise<void> {
    if (rows.length === 0) return;
    const unread = await this.repository.unreadCounts(rows.map((row) => row.userId));
    for (const [userId, unreadCount] of unread) {
      this.emitter.notificationCreated(userId, { unreadCount });
    }
    await this.queues.queue(PUSH_NOTIFICATIONS_QUEUE).addBulk(
      rows.map((row) => {
        const badge = unread.get(row.userId);
        const data: PushJobData = {
          userId: row.userId,
          content: row.content,
          notificationId: row.id,
          ...(badge === undefined ? {} : { badge }),
        };
        return { name: SEND_PUSH_JOB, data, opts: { jobId: `push-${row.id}` } };
      }),
    );
  }
}
