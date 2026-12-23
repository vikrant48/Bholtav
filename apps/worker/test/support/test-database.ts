import { createDatabase, type Database } from '@bholtav/db';

/**
 * Opens the pools of a test file's database. Connecting takes far longer than the production
 * default allows (5 s) when every workspace's tests hit the docker-compose PostgreSQL at once, so
 * tests wait up to 30 s for a connection instead of failing on a slow machine.
 */
export function openTestDatabase(url: string, applicationName: string): Database {
  return createDatabase({ url, applicationName, connectionTimeoutMs: 30_000 });
}
