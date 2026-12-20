import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { DatabaseEnv } from './env.js';
import * as schema from './schema/index.js';

export type Schema = typeof schema;
/** A Drizzle database handle (a pool, or a transaction inside it). */
export type Db = NodePgDatabase<Schema>;
/** The transaction object passed to `db.transaction(async (tx) => ...)`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DatabaseOptions {
  /** Primary (read-write) connection string. */
  readonly url: string;
  /** Read replica connection string. Without it, `replica` is the primary. */
  readonly readUrl?: string | undefined;
  /** Shown in `pg_stat_activity`, e.g. `bholtav-api`. */
  readonly applicationName: string;
  readonly poolMax?: number;
  readonly readPoolMax?: number;
  readonly statementTimeoutMs?: number;
  /** How long to wait for a free connection before failing. */
  readonly connectionTimeoutMs?: number;
  /** Close connections idle for this long. */
  readonly idleTimeoutMs?: number;
  /** Errors of idle pooled connections (e.g. the server restarted). Without a listener they would crash the process. */
  readonly onPoolError?: (error: Error, pool: 'primary' | 'replica') => void;
}

export interface Database {
  /** Read-write handle. Use it for writes, transactions and reads that must see your own writes. */
  readonly primary: Db;
  /**
   * Read-only handle for heavy reads (replica lag applies). Same as `primary` when no replica is
   * configured; connections opened to a replica are read-only either way.
   */
  readonly replica: Db;
  readonly hasReplica: boolean;
  /**
   * Round trip of `SELECT 1` through one pool, in milliseconds. Throws if that database is
   * unreachable. `replica` checks the primary when no replica is configured.
   */
  ping(target?: 'primary' | 'replica'): Promise<number>;
  /** Closes every pool. */
  close(): Promise<void>;
}

function createPool(
  url: string,
  options: DatabaseOptions,
  role: 'primary' | 'replica',
  max: number,
): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    application_name: `${options.applicationName}${role === 'replica' ? '-ro' : ''}`,
    max,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
    idleTimeoutMillis: options.idleTimeoutMs ?? 30_000,
    statement_timeout: options.statementTimeoutMs ?? 10_000,
    // A transaction left open by a bug must not hold locks forever.
    idle_in_transaction_session_timeout: 60_000,
    ...(role === 'replica' ? { options: '-c default_transaction_read_only=on' } : {}),
  });
  pool.on('error', (error) => {
    options.onPoolError?.(error, role);
  });
  return pool;
}

async function timePing(pool: pg.Pool): Promise<number> {
  const started = performance.now();
  await pool.query('SELECT 1');
  return Math.round(performance.now() - started);
}

/**
 * Opens the connection pools (lazily: no connection is made until the first query).
 * One `Database` per process; share it, and call `close()` on shutdown.
 */
export function createDatabase(options: DatabaseOptions): Database {
  const primaryPool = createPool(options.url, options, 'primary', options.poolMax ?? 10);
  const replicaPool =
    options.readUrl === undefined
      ? undefined
      : createPool(options.readUrl, options, 'replica', options.readPoolMax ?? 10);

  const primary = drizzle({ client: primaryPool, schema });
  const replica = replicaPool === undefined ? primary : drizzle({ client: replicaPool, schema });

  return {
    primary,
    replica,
    hasReplica: replicaPool !== undefined,
    ping(target = 'primary') {
      return timePing(target === 'replica' ? (replicaPool ?? primaryPool) : primaryPool);
    },
    async close() {
      await Promise.all([primaryPool.end(), replicaPool?.end()]);
    },
  };
}

/** `DatabaseOptions` from a validated service environment (see `databaseEnvShape`). */
export function databaseOptionsFromEnv(env: DatabaseEnv, applicationName: string): DatabaseOptions {
  return {
    url: env.DATABASE_URL,
    readUrl: env.DATABASE_READ_URL,
    applicationName,
    poolMax: env.DATABASE_POOL_MAX,
    readPoolMax: env.DATABASE_READ_POOL_MAX,
    statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
  };
}
