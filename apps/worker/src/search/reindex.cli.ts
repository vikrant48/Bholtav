/**
 * Full rebuild of the search indices from PostgreSQL, without downtime:
 * `pnpm search:reindex` (root) or `node dist/search/reindex.cli.js` (worker).
 *
 * Rebuilds the listings index, then the saved-searches (percolator) index, whose queries are
 * parsed against the listing fields (Step 13). Pass `listings` or `saved-searches` to rebuild only
 * one of them.
 *
 * Starts only what the reindex needs (database, Redis, OpenSearch), not the job workers.
 * Exit code 0 on success, 1 on failure.
 */
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ensureListingsAlias, ensureSavedSearchesAlias, type SearchClient } from '@bholtav/search';
import { ENV, type Env, loadEnv } from '../config/env.js';
import { DatabaseModule } from '../database/database.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { ListingReindexService } from './listing-reindex.service.js';
import { SavedSearchReindexService } from './saved-search-reindex.service.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SearchCoreModule } from './search-core.module.js';

@Module({})
class ReindexCliModule {
  static register(env: Env): DynamicModule {
    return {
      module: ReindexCliModule,
      global: true,
      imports: [RedisModule, DatabaseModule, SearchCoreModule],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}

const logger = new Logger('SearchReindex');

/** How long to wait for OpenSearch to start (e.g. right after `docker compose up`). */
const READY_TIMEOUT_MS = 120_000;

const TARGETS = ['listings', 'saved-searches'] as const;
type Target = (typeof TARGETS)[number];

/** The indices to rebuild: both by default, or the one named on the command line. */
function targetsFromArgs(args: readonly string[]): readonly Target[] {
  const named = args.filter((arg) => !arg.startsWith('-'));
  if (named.length === 0) return TARGETS;
  const unknown = named.filter((arg) => !(TARGETS as readonly string[]).includes(arg));
  if (unknown.length > 0) {
    throw new Error(`Unknown index ${unknown.join(', ')} (use: ${TARGETS.join(' | ')})`);
  }
  return TARGETS.filter((target) => named.includes(target));
}

/** Waits until OpenSearch answers and the cluster is at least yellow, or throws after the timeout. */
async function waitForOpenSearch(client: SearchClient): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let logged = false;
  for (;;) {
    try {
      const response = await client.cluster.health({ wait_for_status: 'yellow', timeout: '10s' });
      if (response.body.status !== 'red') return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    if (Date.now() >= deadline) throw new Error('OpenSearch did not become ready in time');
    if (!logged) {
      logger.log(`Waiting for OpenSearch at ${env.OPENSEARCH_URL} to be ready...`);
      logged = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

const env = loadEnv();
const app = await NestFactory.createApplicationContext(ReindexCliModule.register(env));
app.enableShutdownHooks();
try {
  const targets = targetsFromArgs(process.argv.slice(2));
  const client = app.get<SearchClient>(SEARCH_CLIENT);
  await waitForOpenSearch(client);
  const options = { replicas: env.OPENSEARCH_REPLICAS };
  if (targets.includes('listings')) {
    // First run on an empty cluster: create the alias so the switch has something to replace.
    await ensureListingsAlias(client, env.OPENSEARCH_INDEX_PREFIX, options);
    const result = await app.get(ListingReindexService).reindex();
    logger.log(`listings: ${JSON.stringify(result)}`);
  }
  if (targets.includes('saved-searches')) {
    await ensureSavedSearchesAlias(client, env.OPENSEARCH_INDEX_PREFIX, options);
    const result = await app.get(SavedSearchReindexService).reindex();
    logger.log(`saved-searches: ${JSON.stringify(result)}`);
  }
  process.exitCode = 0;
} catch (error) {
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
} finally {
  await app.close();
}
