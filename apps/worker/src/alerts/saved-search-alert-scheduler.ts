import { Injectable } from '@nestjs/common';
import type { JobsOptions } from 'bullmq';
import { QueueService } from '../queue/queue.service.js';
import {
  SAVED_SEARCH_ALERTS_QUEUE,
  type SavedSearchAlertJobData,
  SEND_SAVED_SEARCH_ALERT_JOB,
} from './alert-queues.js';

/**
 * Options of a saved search's alert job. Deduplicated per saved search (BullMQ 6 `deduplication`
 * without a TTL: the key lives until the job completes or finally fails), so at most one alert job
 * is pending per saved search however many listings match meanwhile. `keepLastIfActive`: a job
 * added while the alert job is running (a match that came in during the alert, or the alert job
 * re-scheduling itself for the end of the window) is kept and starts once the running one finishes,
 * instead of being dropped.
 */
export function savedSearchAlertJobOptions(savedSearchId: string, delayMs: number): JobsOptions {
  return {
    delay: Math.max(0, Math.ceil(delayMs)),
    deduplication: { id: `saved-search-alert:${savedSearchId}`, keepLastIfActive: true },
  };
}

/** Schedules the (batched) "new matches" alert of a saved search. */
@Injectable()
export class SavedSearchAlertScheduler {
  constructor(private readonly queues: QueueService) {}

  /** Runs the alert job after `delayMs` (0: now), unless one is already pending. */
  async schedule(savedSearchId: string, delayMs: number): Promise<void> {
    const data: SavedSearchAlertJobData = { savedSearchId };
    await this.queues
      .queue(SAVED_SEARCH_ALERTS_QUEUE)
      .add(SEND_SAVED_SEARCH_ALERT_JOB, data, savedSearchAlertJobOptions(savedSearchId, delayMs));
  }
}
