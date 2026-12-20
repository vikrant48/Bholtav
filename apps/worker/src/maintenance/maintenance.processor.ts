import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { QueueService } from '../queue/queue.service.js';
import { PartitionMaintenanceService } from './partition-maintenance.service.js';

/** Queue for periodic database housekeeping. */
export const MAINTENANCE_QUEUE = 'maintenance';
export const ENSURE_PARTITIONS_JOB = 'ensure-partitions';

/**
 * Creates upcoming monthly partitions daily at 00:30 UTC, and once at start-up (`immediately`),
 * so a fresh deployment never writes into the DEFAULT partition.
 */
@Injectable()
export class MaintenanceProcessor implements OnApplicationBootstrap {
  constructor(
    private readonly partitions: PartitionMaintenanceService,
    private readonly queues: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.queues.createWorker(
      MAINTENANCE_QUEUE,
      async (job) => {
        if (job.name !== ENSURE_PARTITIONS_JOB) throw new Error(`Unknown job ${job.name}`);
        return this.partitions.ensurePartitions();
      },
      { concurrency: 1 },
    );
    await this.queues.queue(MAINTENANCE_QUEUE).upsertJobScheduler(
      ENSURE_PARTITIONS_JOB,
      { pattern: '30 0 * * *', tz: 'UTC', immediately: true },
      {
        name: ENSURE_PARTITIONS_JOB,
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: 30,
          removeOnFail: 100,
        },
      },
    );
  }
}
