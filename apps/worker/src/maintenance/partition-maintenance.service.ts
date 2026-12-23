import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Database,
  dropExpiredPartitions,
  ensureMonthlyPartitions,
  MONTHLY_PARTITIONED_TABLES,
  type PartitionMaintenanceResult,
} from '@bholtav/db';
import { ENV, type Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';

/** Months of partitions kept ready after the current one (UTC). */
export const PARTITION_MONTHS_AHEAD = 3;

export interface PartitionReport extends PartitionMaintenanceResult {
  readonly table: string;
}

@Injectable()
export class PartitionMaintenanceService {
  private readonly logger = new Logger('Partitions');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Keeps monthly partitions ready for every partitioned table. */
  async ensurePartitions(): Promise<PartitionReport[]> {
    const reports: PartitionReport[] = [];
    for (const table of MONTHLY_PARTITIONED_TABLES) {
      const result = await ensureMonthlyPartitions(
        this.database.primary,
        table,
        PARTITION_MONTHS_AHEAD,
      );
      if (result.created > 0) {
        this.logger.log(`${table}: created ${String(result.created)} partition(s)`);
      }
      if (result.rowsInDefault) {
        // Rows land there only when their month had no partition (e.g. this job did not run).
        // They block creating that month's partition until moved: needs a person to look.
        this.logger.warn(`${table}_default holds rows: move them into monthly partitions`);
      }
      reports.push({ table, ...result });
    }
    return reports;
  }

  /**
   * Drops the monthly partitions of `notifications` entirely older than
   * NOTIFICATION_RETENTION_DAYS (Step 16). audit_logs and messages are never dropped.
   */
  async dropExpiredPartitions(): Promise<readonly string[]> {
    const { dropped } = await dropExpiredPartitions(
      this.database.primary,
      'notifications',
      this.env.NOTIFICATION_RETENTION_DAYS,
    );
    if (dropped.length > 0) this.logger.log(`notifications: dropped ${dropped.join(', ')}`);
    return dropped;
  }
}
