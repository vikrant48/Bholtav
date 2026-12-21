import { favoritesRemove, favoritesSave, favoritesStatus, type Client } from '@bholtav/api-client';
import { MAX_FAVORITE_STATUS_IDS } from '@bholtav/validation';
import { apiError } from '@/lib/api-error';

export type FavoriteResult = { ok: true } | { ok: false; key: string };

/** Saves (PUT) or removes (DELETE) a listing from the caller's favourites. Both are idempotent. */
export async function setFavorite(
  client: Client,
  listingId: string,
  save: boolean,
): Promise<FavoriteResult> {
  try {
    const path = { listingId };
    const { error, response } = save
      ? await favoritesSave({ client, path })
      : await favoritesRemove({ client, path });
    if (response?.ok === true) return { ok: true };
    return { ok: false, key: apiError(error).key };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Splits `ids` into chunks the status endpoint accepts (1 to MAX_FAVORITE_STATUS_IDS each). */
export function statusChunks(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let start = 0; start < unique.length; start += MAX_FAVORITE_STATUS_IDS) {
    chunks.push(unique.slice(start, start + MAX_FAVORITE_STATUS_IDS));
  }
  return chunks;
}

/**
 * Which of `ids` the caller has saved: one GET /v1/me/favorites/status per chunk of 50.
 * Null when a request failed (the hearts then simply show "not saved").
 */
export async function fetchSavedIds(
  client: Client,
  ids: readonly string[],
): Promise<Set<string> | null> {
  try {
    const results = await Promise.all(
      statusChunks(ids).map((chunk) =>
        favoritesStatus({ client, query: { ids: chunk.join(',') } }),
      ),
    );
    const saved = new Set<string>();
    for (const { data } of results) {
      if (data === undefined) return null;
      for (const id of data.savedIds) saved.add(id);
    }
    return saved;
  } catch {
    return null;
  }
}
