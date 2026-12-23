import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { QueueService } from '../queue/queue.service.js';
import { AlertDataCleanupService } from './alert-data-cleanup.service.js';
import { PartitionMaintenanceService } from './partition-maintenance.service.js';

/** Queue for periodic database housekeeping. */
export const MAINTENANCE_QUEUE = 'maintenance';
export const ENSURE_PARTITIONS_JOB = 'ensure-partitions';
/** Deletes expired recently-viewed rows and old saved-search matches (Step 13). */
export const CLEANUP_ALERT_DATA_JOB = 'cleanup-alert-data';

const DAILY_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: 30,
  removeOnFail: 100,
} as const;

/**
 * Creates upcoming monthly partitions daily at 00:30 UTC, and once at start-up (`immediately`),
 * so a fresh deployment never writes into the DEFAULT partition; the same job drops notification
 * partitions older than NOTIFICATION_RETENTION_DAYS (Step 16). Cleans up old alert data daily at
 * 01:15 UTC.
 */
@Injectable()
export class MaintenanceProcessor implements OnApplicationBootstrap {
  constructor(
    private readonly partitions: PartitionMaintenanceService,
    private readonly cleanup: AlertDataCleanupService,
    private readonly queues: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      MAINTENANCE_QUEUE,
      async (job) => {
        if (job.name === ENSURE_PARTITIONS_JOB) {
          const created = await this.partitions.ensurePartitions();
          const dropped = await this.partitions.dropExpiredPartitions();
          return { created, dropped };
        }
        if (job.name === CLEANUP_ALERT_DATA_JOB) return this.cleanup.run();
        throw new Error(`Unknown job ${job.name}`);
      },
      { concurrency: 1 },
    );
    const queue = this.queues.queue(MAINTENANCE_QUEUE);
    await queue.upsertJobScheduler(
      ENSURE_PARTITIONS_JOB,
      { pattern: '30 0 * * *', tz: 'UTC', immediately: true },
      { name: ENSURE_PARTITIONS_JOB, opts: DAILY_JOB_OPTIONS },
    );
    await queue.upsertJobScheduler(
      CLEANUP_ALERT_DATA_JOB,
      { pattern: '15 1 * * *', tz: 'UTC' },
      { name: CLEANUP_ALERT_DATA_JOB, opts: DAILY_JOB_OPTIONS },
    );
  }
}
