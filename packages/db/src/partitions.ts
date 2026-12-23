import { sql } from 'drizzle-orm';
import type { Db } from './client.js';

/**
 * Tables partitioned by month on `created_at` (brief §4), each with a `<table>_default` partition.
 * Monthly partitions are named `<table>_pYYYYMM` (UTC months, `ensure_monthly_partitions`).
 */
export const MONTHLY_PARTITIONED_TABLES = ['audit_logs', 'notifications', 'messages'] as const;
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

/**
 * Tables whose old monthly partitions are dropped (`dropExpiredPartitions`). audit_logs and
 * messages are kept: they are never dropped by age.
 */
export const RETENTION_PARTITIONED_TABLES = ['notifications'] as const;
export type RetentionPartitionedTable = (typeof RETENTION_PARTITIONED_TABLES)[number];

const MS_PER_DAY = 86_400_000;

/**
 * The monthly partitions (by name) whose whole month ended more than `retentionDays` before `now`.
 * Names that are not `<table>_pYYYYMM` (e.g. the DEFAULT partition) are never returned.
 */
export function expiredPartitionNames(
  table: RetentionPartitionedTable,
  partitionNames: readonly string[],
  retentionDays: number,
  now: Date,
): string[] {
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new RangeError(`retentionDays must be a positive integer, got ${String(retentionDays)}`);
  }
  const cutoff = now.getTime() - retentionDays * MS_PER_DAY;
  const pattern = new RegExp(`^${table}_p(\\d{4})(\\d{2})$`);
  return partitionNames
    .filter((name) => {
      const match = pattern.exec(name);
      if (match === null) return false;
      const year = Number(match[1]);
      const month = Number(match[2]);
      if (month < 1 || month > 12) return false;
      // The partition holds [first of the month, first of the next month) in UTC.
      const monthEnd = Date.UTC(year, month, 1);
      return monthEnd <= cutoff;
    })
    .sort();
}

export interface PartitionRetentionResult {
  /** Partitions detached and dropped by this call. */
  readonly dropped: readonly string[];
}

/**
 * Detaches and drops the monthly partitions of `table` whose whole month is older than
 * `retentionDays` (notifications: NOTIFICATION_RETENTION_DAYS, 90). The DEFAULT partition is
 * never touched. Runs in one transaction under the same advisory lock as
 * `ensure_monthly_partitions`, so concurrent workers do not race.
 */
export async function dropExpiredPartitions(
  db: Db,
  table: RetentionPartitionedTable,
  retentionDays: number,
  now: Date = new Date(),
): Promise<PartitionRetentionResult> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('ensure_monthly_partitions:' || ${table}::regclass::text))`,
    );
    const { rows } = await tx.execute<{ name: string }>(
      sql`SELECT c.relname AS name
          FROM pg_inherits i
          JOIN pg_class c ON c.oid = i.inhrelid
          WHERE i.inhparent = ${table}::regclass`,
    );
    const expired = expiredPartitionNames(
      table,
      rows.map((row) => row.name),
      retentionDays,
      now,
    );
    for (const name of expired) {
      await tx.execute(
        sql`ALTER TABLE ${sql.identifier(table)} DETACH PARTITION ${sql.identifier(name)}`,
      );
      await tx.execute(sql`DROP TABLE ${sql.identifier(name)}`);
    }
    return { dropped: expired };
  });
}
