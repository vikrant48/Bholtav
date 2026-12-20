/**
 * Full reindex of the listings search index from PostgreSQL, without downtime:
 * `pnpm search:reindex` (root) or `node dist/search/reindex.cli.js` (worker).
 *
 * Starts only what the reindex needs (database, Redis, OpenSearch), not the job workers.
 * Exit code 0 on success, 1 on failure.
 */
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ensureListingsAlias } from '@bholtav/search';
import { ENV, type Env, loadEnv } from '../config/env.js';
import { DatabaseModule } from '../database/database.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { ListingReindexService } from './listing-reindex.service.js';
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
const env = loadEnv();
const app = await NestFactory.createApplicationContext(ReindexCliModule.register(env));
app.enableShutdownHooks();
try {
  // First run on an empty cluster: create the alias so the switch has something to replace.
  await ensureListingsAlias(app.get(SEARCH_CLIENT), env.OPENSEARCH_INDEX_PREFIX, {
    replicas: env.OPENSEARCH_REPLICAS,
  });
  const result = await app.get(ListingReindexService).reindex();
  logger.log(JSON.stringify(result));
  process.exitCode = 0;
} catch (error) {
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
} finally {
  await app.close();
}
