import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';

/** `packages/db/migrations`, from both `src/` (tests) and `dist/` (CLI). */
export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** Applied migrations are recorded here (one row per migration). */
export const MIGRATIONS_TABLE = 'schema_migrations';

/** First line of a migration that must run outside a transaction (e.g. CREATE INDEX CONCURRENTLY). */
const NO_TRANSACTION_MARKER = '-- migrate:no-transaction';

/** Fixed key for `pg_advisory_lock`: only one migrator runs at a time per database. */
const ADVISORY_LOCK_KEY = 7_341_027_190;

export interface Migration {
  /** drizzle-kit tag, e.g. `0001_initial_tables`. Applied in journal order. */
  readonly tag: string;
  readonly upSql: string;
  readonly downSql: string;
  /** SHA-256 of the up SQL (line endings normalised): detects edits to applied migrations. */
  readonly checksum: string;
  readonly transactional: boolean;
}

export interface MigrationStatus {
  readonly tag: string;
  readonly appliedAt: Date | null;
}

export interface MigratorLogger {
  info(message: string): void;
}

export interface MigratorOptions {
  readonly dir?: string;
  readonly logger?: MigratorLogger;
  /** Give up on a lock held by live traffic instead of queueing behind it (default 10 s). */
  readonly lockTimeoutMs?: number;
}

interface Journal {
  entries: { idx: number; tag: string }[];
}

function normalise(sql: string): string {
  return sql.replace(/\r\n/g, '\n');
}

function checksum(sql: string): string {
  return createHash('sha256').update(normalise(sql)).digest('hex');
}

/**
 * Reads the migrations listed in drizzle-kit's journal (`meta/_journal.json`). Each `<tag>.sql`
 * (generated, or written for `--custom` migrations) must have a hand-written `<tag>.down.sql`.
 */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): Migration[] {
  const journal = JSON.parse(readFileSync(join(dir, 'meta', '_journal.json'), 'utf8')) as Journal;
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx);
  return entries.map(({ tag }) => {
    const upPath = join(dir, `${tag}.sql`);
    const downPath = join(dir, `${tag}.down.sql`);
    if (!existsSync(downPath)) {
      throw new Error(`Migration ${tag} has no down migration: create ${tag}.down.sql`);
    }
    const upSql = normalise(readFileSync(upPath, 'utf8'));
    return {
      tag,
      upSql,
      downSql: normalise(readFileSync(downPath, 'utf8')),
      checksum: checksum(upSql),
      transactional: !upSql.trimStart().startsWith(NO_TRANSACTION_MARKER),
    };
  });
}

interface AppliedRow {
  tag: string;
  checksum: string;
  applied_at: Date;
}

/**
 * Applies and rolls back migrations. Every run holds a session advisory lock, so concurrent
 * deploys cannot interleave, and every migration runs in its own transaction together with the
 * bookkeeping row, so a failed migration leaves nothing behind.
 */
export class Migrator {
  private readonly migrations: Migration[];
  private readonly logger: MigratorLogger;
  private readonly lockTimeoutMs: number;

  constructor(
    private readonly connectionString: string,
    options: MigratorOptions = {},
  ) {
    this.migrations = loadMigrations(options.dir);
    this.logger = options.logger ?? { info: () => undefined };
    this.lockTimeoutMs = options.lockTimeoutMs ?? 10_000;
  }

  /** Every known migration and whether it is applied. */
  async status(): Promise<MigrationStatus[]> {
    return this.withClient(async (client) => {
      const applied = await this.verifiedApplied(client);
      return this.migrations.map((migration, index) => ({
        tag: migration.tag,
        appliedAt: applied[index]?.applied_at ?? null,
      }));
    });
  }

  /** Applies every pending migration in order. Returns the tags applied. */
  async migrate(): Promise<string[]> {
    return this.withClient(async (client) => {
      const applied = await this.verifiedApplied(client);
      const done: string[] = [];
      for (const migration of this.migrations.slice(applied.length)) {
        this.logger.info(`Applying ${migration.tag}`);
        await this.run(client, migration.transactional, async () => {
          await client.query(migration.upSql);
          await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (tag, checksum) VALUES ($1, $2)`, [
            migration.tag,
            migration.checksum,
          ]);
        });
        done.push(migration.tag);
      }
      return done;
    });
  }

  /** Rolls back the last `steps` applied migrations (newest first). Returns the tags rolled back. */
  async rollback(steps = 1): Promise<string[]> {
    if (!Number.isInteger(steps) || steps < 1) {
      throw new RangeError('rollback: steps must be a positive integer');
    }
    return this.withClient(async (client) => {
      const applied = await this.verifiedApplied(client);
      const toRevert = this.migrations.slice(0, applied.length).slice(-steps).reverse();
      const done: string[] = [];
      for (const migration of toRevert) {
        this.logger.info(`Rolling back ${migration.tag}`);
        await this.run(client, migration.transactional, async () => {
          await client.query(migration.downSql);
          await client.query(`DELETE FROM ${MIGRATIONS_TABLE} WHERE tag = $1`, [migration.tag]);
        });
        done.push(migration.tag);
      }
      return done;
    });
  }

  /** Rolls back every applied migration. */
  async rollbackAll(): Promise<string[]> {
    const applied = (await this.status()).filter((entry) => entry.appliedAt !== null).length;
    return applied === 0 ? [] : this.rollback(applied);
  }

  private async run(
    client: pg.Client,
    transactional: boolean,
    work: () => Promise<void>,
  ): Promise<void> {
    if (!transactional) {
      await work();
      return;
    }
    await client.query('BEGIN');
    try {
      await work();
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }

  /**
   * Applied migrations, after checking they are exactly the first N known migrations with
   * unchanged SQL. Anything else (an edited or unknown migration) stops the run.
   */
  private async verifiedApplied(client: pg.Client): Promise<AppliedRow[]> {
    const { rows } = await client.query<AppliedRow>(
      `SELECT tag, checksum, applied_at FROM ${MIGRATIONS_TABLE} ORDER BY applied_at, tag`,
    );
    rows.forEach((row, index) => {
      const expected = this.migrations[index];
      if (expected?.tag !== row.tag) {
        throw new Error(
          `Applied migration ${row.tag} does not match the migration files (expected ${expected?.tag ?? 'none'}).`,
        );
      }
      if (expected.checksum !== row.checksum) {
        throw new Error(
          `Migration ${row.tag} was changed after it was applied. Add a new migration instead.`,
        );
      }
    });
    return rows;
  }

  private async withClient<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
    const client = new pg.Client({
      connectionString: this.connectionString,
      application_name: 'bholtav-migrator',
    });
    await client.connect();
    try {
      await client.query('SET statement_timeout = 0');
      // Wait for any other migrator first (lock_timeout would cut this wait short), then make DDL
      // give up quickly instead of queueing behind live traffic.
      await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
      try {
        await client.query(`SET lock_timeout = ${String(this.lockTimeoutMs)}`);
        await client.query(
          `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
             tag text PRIMARY KEY,
             checksum text NOT NULL,
             applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
           )`,
        );
        return await work(client);
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
      }
    } finally {
      await client.end();
    }
  }
}
