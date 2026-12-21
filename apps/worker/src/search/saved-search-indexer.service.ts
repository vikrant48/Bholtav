import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  listingMatchParamsSchema,
  savedSearchesAlias,
  type SearchClient,
  toSavedSearchDocument,
} from '@bholtav/search';
import { ENV, type Env } from '../config/env.js';
import {
  type IndexTarget,
  type IndexWriteResult,
  summarizeBulkResponse,
} from './listing-indexer.service.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import {
  SavedSearchIndexRepository,
  type SavedSearchIndexRow,
} from './saved-search-index.repository.js';

type BulkLine = Record<string, unknown>;

/**
 * Brings the saved-searches percolator index in line with the database (Step 13). For each saved
 * search the current row is read: a search with alerts on is indexed as its match query, anything
 * else (alerts off, deleted) is removed, so it can no longer match new listings.
 *
 * Documents use external versioning with the row's `updated_at` (ms), like the listings index: a
 * job that read an older row never overwrites a newer document.
 */
@Injectable()
export class SavedSearchIndexer {
  private readonly logger = new Logger('SavedSearchIndexer');

  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly repository: SavedSearchIndexRepository,
  ) {}

  /** The live index (through the alias). */
  get aliasTarget(): IndexTarget {
    return { index: savedSearchesAlias(this.env.OPENSEARCH_INDEX_PREFIX), isAlias: true };
  }

  /** Syncs these saved searches into the live index. */
  sync(ids: readonly string[]): Promise<IndexWriteResult> {
    return this.write(this.aliasTarget, ids);
  }

  /** Syncs these saved searches into `target`. Throws when any write failed (the job is retried). */
  async write(target: IndexTarget, ids: readonly string[]): Promise<IndexWriteResult> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return { indexed: 0, deleted: 0, stale: 0 };
    const rows = await this.repository.load(unique);
    const body = buildSavedSearchBulkBody(target, unique, rows, (id, reason) => {
      // A bug (the API writes these params): never match with a query we cannot trust.
      this.logger.error(`Saved search ${id} has invalid search_params; removed from the index`);
      this.logger.debug(reason);
    });
    const response = await this.client.bulk({
      body,
      ...(target.isAlias ? { require_alias: true } : {}),
    });
    return summarizeBulkResponse(response.body.items);
  }
}

/**
 * Bulk lines for these IDs: an index action with the percolator document (alerts on, valid
 * filters), or a delete. `onInvalid` is told about rows whose stored filters fail validation.
 */
export function buildSavedSearchBulkBody(
  target: IndexTarget,
  ids: readonly string[],
  rows: ReadonlyMap<string, SavedSearchIndexRow>,
  onInvalid: (id: string, reason: string) => void = () => undefined,
): BulkLine[] {
  const body: BulkLine[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    if (row === undefined) {
      body.push({ delete: { _index: target.index, _id: id } });
      continue;
    }
    const versioning = { version: row.updatedAt.getTime(), version_type: 'external_gte' };
    const params = row.alertsEnabled ? listingMatchParamsSchema.safeParse(row.searchParams) : null;
    if (params?.success === false) onInvalid(id, params.error.message);
    if (params?.success !== true) {
      body.push({ delete: { _index: target.index, _id: id, ...versioning } });
      continue;
    }
    body.push(
      { index: { _index: target.index, _id: id, ...versioning } },
      { ...toSavedSearchDocument({ savedSearchId: id, userId: row.userId, params: params.data }) },
    );
  }
  return body;
}
