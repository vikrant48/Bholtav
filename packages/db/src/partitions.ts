import { sql } from 'drizzle-orm';
import type { Db } from './client.js';

/**
 * Tables partitioned by month on `created_at` (brief §4), each with a `<table>_default` partition.
 * messages joins this list in the step that creates it.
 *
 * TODO(Step 16): drop partitions older than each table's retention (notifications: 90 days,
 * NOTIFICATION_RETENTION_DAYS); until then reads filter on created_at and old partitions stay.
 */
export const MONTHLY_PARTITIONED_TABLES = ['audit_logs', 'notifications'] as const;
export type MonthlyPartitionedTable = (typeof MONTHLY_PARTITIONED_TABLES)[number];

export interface PartitionMaintenanceResult {
  /** Partitions created by this call. */
  readonly created: number;
  /** The DEFAULT partition holds rows, i.e. rows of a month that had no partition yet. */
  readonly rowsInDefault: boolean;
}

/**
 * Creates the monthly partitions of `table` for the current UTC month and the next `monthsAhead`
 * (idempotent; concurrent calls are serialised by the database function). Fails if rows of a
 * missing month already sit in the DEFAULT partition: they must be moved first.
 */
export async function ensureMonthlyPartitions(
  db: Db,
  table: MonthlyPartitionedTable,
  monthsAhead: number,
): Promise<PartitionMaintenanceResult> {
  const { rows } = await db.execute<{ created: number }>(
    sql`SELECT ensure_monthly_partitions(${table}::regclass, ${monthsAhead}) AS created`,
  );
  const { rows: inDefault } = await db.execute<{ found: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM ${sql.identifier(`${table}_default`)}) AS found`,
  );
  return { created: rows[0]?.created ?? 0, rowsInDefault: inDefault[0]?.found ?? false };
}
