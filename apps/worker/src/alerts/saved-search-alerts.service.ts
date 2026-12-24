import { Injectable, Logger } from '@nestjs/common';
import type { SavedSearchNewMatchesData } from '@bholtav/validation';
import { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import type { SavedCenterNotification } from '../notifications/notifications.repository.js';
import { newMatchesData } from './alert-data.js';
import { AlertsRepository } from './alerts.repository.js';
import { SavedSearchAlertScheduler } from './saved-search-alert-scheduler.js';

export type SavedSearchAlertResult =
  | { readonly outcome: 'alerted'; readonly count: number }
  | { readonly outcome: 'rescheduled'; readonly delayMs: number }
  | { readonly outcome: 'skipped'; readonly reason: string; readonly dismissed: number };

function savedAlert(
  row: { readonly id: string; readonly userId: string },
  data: SavedSearchNewMatchesData,
): SavedCenterNotification {
  return { id: row.id, userId: row.userId, content: { type: 'saved_search.new_matches', data } };
}

/** Saved searches read per sweep query. */
const SWEEP_BATCH_SIZE = 1_000;

/**
 * Sends the batched "new matches" alerts of saved searches (Step 13, user decision: at most one
 * alert per saved search per `savedSearchAlertWindowMinutes` (marketplace_settings, admin-editable from
 * Step 20), matches collected meanwhile go into
 * the next one).
 *
 * The alert is an in-app notification row (`saved_search.new_matches`). The whole job is one
 * transaction with the saved search locked, so two runs never send two alerts for the same matches.
 */
@Injectable()
export class SavedSearchAlertsService {
  private readonly logger = new Logger('SavedSearchAlerts');

  constructor(
    private readonly settings: MarketplaceSettingsService,
    private readonly repository: AlertsRepository,
    private readonly scheduler: SavedSearchAlertScheduler,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  async send(savedSearchId: string): Promise<SavedSearchAlertResult> {
    const windowMinutes = (await this.settings.timings()).savedSearchAlertWindowMinutes;
    let alert: SavedCenterNotification | undefined;
    const result = await this.repository.primary.transaction(
      async (tx): Promise<SavedSearchAlertResult> => {
        alert = undefined;
        const search = await this.repository.lockSavedSearch(tx, savedSearchId, windowMinutes);
        // Deleted: its matches went with it.
        if (search === undefined) {
          return { outcome: 'skipped', reason: 'saved search deleted', dismissed: 0 };
        }
        // Alerts off: drop what was collected, so turning them on later does not alert old items.
        if (!search.alertsEnabled) {
          const dismissed = await this.repository.dismissPendingMatches(tx, search.id, 'all');
          return { outcome: 'skipped', reason: 'alerts off', dismissed };
        }
        const dismissed = await this.repository.dismissPendingMatches(tx, search.id, 'unavailable');
        if (!(await this.repository.hasAvailablePendingMatches(tx, search.id))) {
          return { outcome: 'skipped', reason: 'no new matches', dismissed };
        }
        if (search.windowDelayMs > 0) {
          return { outcome: 'rescheduled', delayMs: search.windowDelayMs };
        }

        const matches = await this.repository.claimAvailablePendingMatches(tx, search.id);
        const data = newMatchesData(search, matches);
        if (data === null) return { outcome: 'skipped', reason: 'no new matches', dismissed };
        const [row] = await this.repository.insertNotifications(tx, [
          { userId: search.userId, type: 'saved_search.new_matches', data },
        ]);
        await this.repository.markAlerted(tx, search.id);
        if (row !== undefined) alert = savedAlert(row, data);
        return { outcome: 'alerted', count: data.count };
      },
    );

    if (result.outcome === 'rescheduled') {
      // Added while this job runs: BullMQ keeps it and starts it once this job has finished.
      await this.scheduler.schedule(savedSearchId, result.delayMs);
    }
    // After the commit: the live unread badge and the push (Step 16; the push respects the user's
    // "saved searches" switch, quiet hours and hourly cap).
    if (alert !== undefined) await this.dispatcher.notifySaved([alert]);
    return result;
  }

  /**
   * Schedules the alert job of every saved search with pending matches (deduplicated, so searches
   * that already have one are unchanged). A safety net for alert jobs lost outside the database,
   * e.g. Redis data loss: matches are only ever recorded in PostgreSQL.
   */
  async sweep(): Promise<number> {
    const windowMinutes = (await this.settings.timings()).savedSearchAlertWindowMinutes;
    let scheduled = 0;
    for (let afterId: string | null = null; ;) {
      const due = await this.repository.searchesWithPendingMatches(
        afterId,
        SWEEP_BATCH_SIZE,
        windowMinutes,
      );
      for (const alert of due) {
        await this.scheduler.schedule(alert.savedSearchId, alert.delayMs);
      }
      scheduled += due.length;
      if (due.length < SWEEP_BATCH_SIZE) break;
      afterId = due[due.length - 1]?.savedSearchId ?? null;
    }
    if (scheduled > 0) {
      this.logger.log(`Checked the alerts of ${String(scheduled)} saved searches with new matches`);
    }
    return scheduled;
  }
}
