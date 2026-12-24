import { type SearchClient, searchErrorStatus, searchErrorType } from './client.js';
import {
  listingsAlias,
  listingsIndexBody,
  type ListingsIndexOptions,
  listingsIndexPattern,
  newListingsIndexName,
} from './listings-index.js';
import {
  newSavedSearchesIndexName,
  savedSearchesAlias,
  savedSearchesIndexBody,
  savedSearchesIndexPattern,
} from './saved-searches-index.js';

/**
 * An index family behind an alias (listings, saved searches): a full rebuild creates a new
 * concrete index and swaps the alias atomically.
 */
interface AliasedIndex {
  alias(prefix: string): string;
  pattern(prefix: string): string;
  newName(prefix: string, now: Date): string;
  body(options: ListingsIndexOptions): Record<string, unknown>;
}

const LISTINGS: AliasedIndex = {
  alias: listingsAlias,
  pattern: listingsIndexPattern,
  newName: newListingsIndexName,
  body: listingsIndexBody,
};

const SAVED_SEARCHES: AliasedIndex = {
  alias: savedSearchesAlias,
  pattern: savedSearchesIndexPattern,
  newName: newSavedSearchesIndexName,
  body: savedSearchesIndexBody,
};

async function aliasTargets(
  client: SearchClient,
  kind: AliasedIndex,
  prefix: string,
): Promise<string[]> {
  try {
    const response = await client.indices.getAlias({ name: kind.alias(prefix) });
    return Object.keys(response.body);
  } catch (error) {
    if (searchErrorStatus(error) === 404) return [];
    throw error;
  }
}

const MAX_NAME_ATTEMPTS = 5;
const CREATE_TIMEOUT_MS = 60_000;

async function createIndex(
  client: SearchClient,
  kind: AliasedIndex,
  prefix: string,
  options: ListingsIndexOptions,
  now: Date,
): Promise<string> {
  // Names are unique per second, so the name can already be taken: by another creator in the same
  // second (the start-up check creates an index and the rebuild it queues creates the next one),
  // or by this very create when it was slow, timed out and the client retried it. Never adopt
  // that index (it may be behind the alias already): take the next free name. An empty index left
  // over by a retried create is deleted by the next full reindex.
  const base = kind.newName(prefix, now);
  for (let attempt = 1; ; attempt += 1) {
    const index = attempt === 1 ? base : `${base}-${String(attempt)}`;
    try {
      // Creating an index waits for its shard; give a busy server time before the client retries.
      await client.indices.create(
        { index, body: kind.body(options) },
        { requestTimeout: CREATE_TIMEOUT_MS },
      );
      return index;
    } catch (error) {
      const taken = searchErrorType(error) === 'resource_already_exists_exception';
      if (!taken || attempt >= MAX_NAME_ATTEMPTS) throw error;
    }
  }
}

async function ensureAlias(
  client: SearchClient,
  kind: AliasedIndex,
  prefix: string,
  options: ListingsIndexOptions,
): Promise<boolean> {
  if ((await aliasTargets(client, kind, prefix)).length > 0) return false;
  const index = await createIndex(client, kind, prefix, options, new Date());
  try {
    await client.indices.updateAliases({
      body: { actions: [{ add: { index, alias: kind.alias(prefix), is_write_index: true } }] },
    });
  } catch (error) {
    // Another process created the alias first: keep theirs, drop ours.
    await client.indices.delete({ index }).catch(() => undefined);
    if ((await aliasTargets(client, kind, prefix)).length > 0) return false;
    throw error;
  }
  return true;
}

async function switchAlias(
  client: SearchClient,
  kind: AliasedIndex,
  prefix: string,
  index: string,
): Promise<string[]> {
  const alias = kind.alias(prefix);
  const previous = (await aliasTargets(client, kind, prefix)).filter((name) => name !== index);
  await client.indices.updateAliases({
    body: {
      actions: [
        ...previous.map((name) => ({ remove: { index: name, alias } })),
        { add: { index, alias, is_write_index: true } },
      ],
    },
  });
  return previous;
}

async function deleteUnused(
  client: SearchClient,
  kind: AliasedIndex,
  prefix: string,
): Promise<string[]> {
  const inUse = new Set(await aliasTargets(client, kind, prefix));
  const response = await client.indices.get({ index: kind.pattern(prefix) });
  const unused = Object.keys(response.body).filter((name) => !inUse.has(name));
  if (unused.length > 0) await client.indices.delete({ index: unused.join(',') });
  return unused;
}

// ── Listings ────────────────────────────────────────────────────────────

/** The concrete indices the listings alias points at (normally exactly one). */
export function listingsAliasTargets(client: SearchClient, prefix: string): Promise<string[]> {
  return aliasTargets(client, LISTINGS, prefix);
}

/** Creates a new, empty concrete listings index (not yet behind the alias). Returns its name. */
export function createListingsIndex(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
  now: Date = new Date(),
): Promise<string> {
  return createIndex(client, LISTINGS, prefix, options, now);
}

/**
 * Makes sure the listings alias exists. When it does not (first start, or a wiped cluster), an
 * empty index is created behind it. Returns true when it was created: the caller should then
 * fill it with a full reindex.
 */
export function ensureListingsAlias(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
): Promise<boolean> {
  return ensureAlias(client, LISTINGS, prefix, options);
}

/**
 * Points the alias at `index` in one atomic step and returns the indices it pointed at before.
 * Readers never see an empty or half-filled index.
 */
export function switchListingsAlias(
  client: SearchClient,
  prefix: string,
  index: string,
): Promise<string[]> {
  return switchAlias(client, LISTINGS, prefix, index);
}

/** Deletes listings indices of this prefix that are not behind the alias (old reindex leftovers). */
export function deleteUnusedListingsIndices(
  client: SearchClient,
  prefix: string,
): Promise<string[]> {
  return deleteUnused(client, LISTINGS, prefix);
}

// ── Saved searches (percolator, Step 13) ────────────────────────────────

/** The concrete indices the saved-searches alias points at (normally exactly one). */
export function savedSearchesAliasTargets(client: SearchClient, prefix: string): Promise<string[]> {
  return aliasTargets(client, SAVED_SEARCHES, prefix);
}

/** Creates a new, empty concrete saved-searches index (not yet behind the alias). */
export function createSavedSearchesIndex(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
  now: Date = new Date(),
): Promise<string> {
  return createIndex(client, SAVED_SEARCHES, prefix, options, now);
}

/**
 * Makes sure the saved-searches alias exists, creating an empty index behind it if not. Returns
 * true when it was created: the caller should then rebuild it from PostgreSQL.
 */
export function ensureSavedSearchesAlias(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
): Promise<boolean> {
  return ensureAlias(client, SAVED_SEARCHES, prefix, options);
}

/** Points the saved-searches alias at `index` atomically; returns the indices it pointed at. */
export function switchSavedSearchesAlias(
  client: SearchClient,
  prefix: string,
  index: string,
): Promise<string[]> {
  return switchAlias(client, SAVED_SEARCHES, prefix, index);
}

/** Deletes saved-searches indices of this prefix that are not behind the alias. */
export function deleteUnusedSavedSearchesIndices(
  client: SearchClient,
  prefix: string,
): Promise<string[]> {
  return deleteUnused(client, SAVED_SEARCHES, prefix);
}
