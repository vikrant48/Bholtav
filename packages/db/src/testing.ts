import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { Migrator } from './migrator.js';

/**
 * Server used by integration tests: `TEST_DATABASE_URL`, or the docker-compose database.
 * Tests never touch that database's data: each test file creates its own temporary database.
 */
export function testServerUrl(): string {
  return (
    process.env.TEST_DATABASE_URL ?? 'postgres://bholtav:bholtav_local_only@localhost:5432/bholtav'
  );
}

export interface TestDatabase {
  /** Connection string of the temporary database. */
  readonly url: string;
  readonly name: string;
  /** Drops the database (closing any connection still open to it). */
  drop(): Promise<void>;
}

async function withAdminClient<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: testServerUrl() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates an empty, uniquely named database on the test server, optionally with every migration
 * applied. Requires a role that may CREATE DATABASE (the docker-compose and CI roles can).
 */
export async function createTestDatabase(
  options: { migrate?: boolean } = {},
): Promise<TestDatabase> {
  const name = `bholtav_test_${randomBytes(6).toString('hex')}`;
  await withAdminClient((client) => client.query(`CREATE DATABASE "${name}"`));
  const url = new URL(testServerUrl());
  url.pathname = `/${name}`;
  const database: TestDatabase = {
    url: url.toString(),
    name,
    drop: () =>
      withAdminClient(async (client) => {
        await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }),
  };
  if (options.migrate === true) {
    await new Migrator(database.url).migrate();
  }
  return database;
}
