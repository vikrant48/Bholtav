import { type SearchClient, searchErrorStatus } from './client.js';
import {
  listingsAlias,
  listingsIndexBody,
  type ListingsIndexOptions,
  listingsIndexPattern,
  newListingsIndexName,
} from './listings-index.js';

/** The concrete indices the listings alias points at (normally exactly one). */
export async function listingsAliasTargets(
  client: SearchClient,
  prefix: string,
): Promise<string[]> {
  try {
    const response = await client.indices.getAlias({ name: listingsAlias(prefix) });
    return Object.keys(response.body);
  } catch (error) {
    if (searchErrorStatus(error) === 404) return [];
    throw error;
  }
}

/** Creates a new, empty concrete listings index (not yet behind the alias). Returns its name. */
export async function createListingsIndex(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
  now: Date = new Date(),
): Promise<string> {
  const index = newListingsIndexName(prefix, now);
  await client.indices.create({ index, body: listingsIndexBody(options) });
  return index;
}

/**
 * Makes sure the listings alias exists. When it does not (first start, or a wiped cluster), an
 * empty index is created behind it. Returns true when it was created: the caller should then
 * fill it with a full reindex.
 */
export async function ensureListingsAlias(
  client: SearchClient,
  prefix: string,
  options: ListingsIndexOptions = {},
): Promise<boolean> {
  if ((await listingsAliasTargets(client, prefix)).length > 0) return false;
  const index = await createListingsIndex(client, prefix, options);
  try {
    await client.indices.updateAliases({
      body: { actions: [{ add: { index, alias: listingsAlias(prefix), is_write_index: true } }] },
    });
  } catch (error) {
    // Another process created the alias first: keep theirs, drop ours.
    await client.indices.delete({ index }).catch(() => undefined);
    if ((await listingsAliasTargets(client, prefix)).length > 0) return false;
    throw error;
  }
  return true;
}

/**
 * Points the alias at `index` in one atomic step and returns the indices it pointed at before.
 * Readers never see an empty or half-filled index.
 */
export async function switchListingsAlias(
  client: SearchClient,
  prefix: string,
  index: string,
): Promise<string[]> {
  const alias = listingsAlias(prefix);
  const previous = (await listingsAliasTargets(client, prefix)).filter((name) => name !== index);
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

/** Deletes listings indices of this prefix that are not behind the alias (old reindex leftovers). */
export async function deleteUnusedListingsIndices(
  client: SearchClient,
  prefix: string,
): Promise<string[]> {
  const inUse = new Set(await listingsAliasTargets(client, prefix));
  const response = await client.indices.get({ index: listingsIndexPattern(prefix) });
  const unused = Object.keys(response.body).filter((name) => !inUse.has(name));
  if (unused.length > 0) await client.indices.delete({ index: unused.join(',') });
  return unused;
}
