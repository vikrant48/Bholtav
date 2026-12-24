import { Injectable } from '@nestjs/common';
import type { NotificationSettingsRow, Tx } from '@bholtav/db';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type NotificationSettings,
  type UpdateNotificationSettingsRequest,
} from '@bholtav/validation';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { NOTIFICATION_SETTINGS_WRITE_LIMIT } from './notifications.constants.js';
import {
  NotificationSettingsRepository,
  type NotificationSettingsValues,
} from './notification-settings.repository.js';

/** The settings as the clients get them; the defaults when the user never changed them. */
export function toNotificationSettings(
  row: NotificationSettingsRow | undefined,
): NotificationSettings {
  if (row === undefined) {
    return {
      push: { ...DEFAULT_NOTIFICATION_SETTINGS.push },
      quietHours: { ...DEFAULT_NOTIFICATION_SETTINGS.quietHours },
    };
  }
  return {
    push: {
      messages: row.pushMessages,
      offers: row.pushOffers,
      savedSearches: row.pushSavedSearches,
      priceDrops: row.pushPriceDrops,
      orders: row.pushOrders,
      listings: row.pushListings,
    },
    quietHours: {
      enabled: row.quietHoursEnabled,
      startMinute: row.quietStartMinute,
      endMinute: row.quietEndMinute,
      timezone: row.timezone,
    },
  };
}

/** The current settings with the change applied, as columns. */
export function mergeNotificationSettings(
  current: NotificationSettings,
  change: UpdateNotificationSettingsRequest,
): NotificationSettingsValues {
  const push = { ...current.push, ...change.push };
  const quietHours = change.quietHours ?? current.quietHours;
  return {
    pushMessages: push.messages,
    pushOffers: push.offers,
    pushSavedSearches: push.savedSearches,
    pushPriceDrops: push.priceDrops,
    pushOrders: push.orders,
    pushListings: push.listings,
    quietHoursEnabled: quietHours.enabled,
    quietStartMinute: quietHours.startMinute,
    quietEndMinute: quietHours.endMinute,
    timezone: quietHours.timezone,
  };
}

/**
 * Push notification settings (Step 16): one switch per category and optional quiet hours (user
 * decision: off by default, 22:00–08:00 in the user's timezone). The worker reads the same row
 * before every push; the in-app Alerts list is not affected by them. Only the caller's own row is
 * ever read or changed.
 */
@Injectable()
export class NotificationSettingsService {
  constructor(
    private readonly repository: NotificationSettingsRepository,
    private readonly limiter: RateLimiter,
  ) {}

  async get(userId: string): Promise<NotificationSettings> {
    return toNotificationSettings(await this.repository.find(userId));
  }

  /** Applies a partial change (any push switches and/or the whole quiet hours block). */
  async update(
    userId: string,
    change: UpdateNotificationSettingsRequest,
  ): Promise<NotificationSettings> {
    await this.limiter.consume(
      'user:notification-settings',
      userId,
      NOTIFICATION_SETTINGS_WRITE_LIMIT,
    );
    const row = await this.repository.primary.transaction(async (tx) => {
      const current = await this.repository.lockOrCreate(tx, userId);
      return this.repository.update(
        tx,
        userId,
        mergeNotificationSettings(toNotificationSettings(current), change),
      );
    });
    return toNotificationSettings(row);
  }

  /** Account deletion, in its transaction. */
  async deleteOf(tx: Tx, userId: string): Promise<void> {
    await this.repository.deleteOf(tx, userId);
  }
}
