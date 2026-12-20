import { Inject, Injectable } from '@nestjs/common';
import {
  listingsAlias,
  type ListingIndexSource,
  type SearchClient,
  toListingSearchDocument,
} from '@bholtav/search';
import { ENV, type Env } from '../config/env.js';
import { SEARCH_CLIENT } from './search-client.provider.js';
import { SearchRepository } from './search.repository.js';

/** Where a bulk write goes. */
export interface IndexTarget {
  readonly index: string;
  /**
   * True when `index` is the alias: the write then fails instead of creating a new index with
   * guessed (dynamic) mappings if the alias was deleted.
   */
  readonly isAlias: boolean;
}

export interface IndexWriteResult {
  readonly indexed: number;
  readonly deleted: number;
  /** Writes skipped because the index already holds a newer version of the listing. */
  readonly stale: number;
}

type BulkLine = Record<string, unknown>;

/**
 * Brings index documents in line with the database. For each listing ID the current row is read
 * and the document is written (listing active and seller active) or deleted (anything else, or
 * the listing is gone). The payload of the outbox event is not trusted for content: events can
 * arrive late or twice, the database is the source of truth (brief §4).
 *
 * Documents use external versioning with the listing's `updated_at` (ms): a job that read an
 * older row can never overwrite a newer document, and re-syncing the same row (e.g. after a
 * seller change that does not touch the listing) is allowed (`external_gte`).
 */
@Injectable()
export class ListingIndexer {
  constructor(
    @Inject(SEARCH_CLIENT) private readonly client: SearchClient,
    @Inject(ENV) private readonly env: Env,
    private readonly repository: SearchRepository,
  ) {}

  /** The live index (through the alias). */
  get aliasTarget(): IndexTarget {
    return { index: listingsAlias(this.env.OPENSEARCH_INDEX_PREFIX), isAlias: true };
  }

  /** Syncs these listings into the live index. */
  sync(ids: readonly string[]): Promise<IndexWriteResult> {
    return this.write(this.aliasTarget, ids);
  }

  /** Syncs these listings into `target`. Throws when any write failed (the job is retried). */
  async write(target: IndexTarget, ids: readonly string[]): Promise<IndexWriteResult> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return { indexed: 0, deleted: 0, stale: 0 };
    const sources = await this.repository.loadSources(unique);
    const body = buildBulkBody(target, unique, sources);

    const response = await this.client.bulk({
      body,
      ...(target.isAlias ? { require_alias: true } : {}),
    });
    return summarizeBulkResponse(response.body.items);
  }
}

/** Bulk lines for these IDs: an index action with the document, or a delete. */
export function buildBulkBody(
  target: IndexTarget,
  ids: readonly string[],
  sources: ReadonlyMap<string, ListingIndexSource>,
): BulkLine[] {
  const body: BulkLine[] = [];
  for (const id of ids) {
    const source = sources.get(id);
    const document = source === undefined ? null : toListingSearchDocument(source);
    const versioning =
      source === undefined
        ? {}
        : { version: source.updatedAt.getTime(), version_type: 'external_gte' };
    if (document === null) {
      body.push({ delete: { _index: target.index, _id: id, ...versioning } });
    } else {
      body.push({ index: { _index: target.index, _id: id, ...versioning } }, { ...document });
    }
  }
  return body;
}

interface BulkItemResult {
  readonly status: number;
  readonly result?: string;
  readonly error?: { readonly type?: string; readonly reason?: string | null };
}

/**
 * Counts the outcome of each bulk item. A version conflict (a newer document is already there)
 * and deleting a document that is not there are fine; any other failure throws.
 */
export function summarizeBulkResponse(
  items: readonly Partial<Record<string, BulkItemResult>>[],
): IndexWriteResult {
  let indexed = 0;
  let deleted = 0;
  let stale = 0;
  const failures: string[] = [];
  for (const item of items) {
    const [action, outcome] = Object.entries(item)[0] ?? [];
    if (action === undefined || outcome === undefined) continue;
    if (outcome.status === 409) {
      stale += 1;
    } else if (action === 'delete' && (outcome.status === 404 || outcome.status < 300)) {
      deleted += 1;
    } else if (outcome.status < 300) {
      indexed += 1;
    } else {
      failures.push(
        `${action} ${String(outcome.status)} ${outcome.error?.type ?? ''}: ${outcome.error?.reason ?? ''}`,
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Search bulk write failed for ${String(failures.length)} item(s): ${failures.slice(0, 5).join('; ')}`,
    );
  }
  return { indexed, deleted, stale };
}
