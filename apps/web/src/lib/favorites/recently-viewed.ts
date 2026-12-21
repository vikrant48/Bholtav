import {
  recentlyViewedClear,
  recentlyViewedList,
  recentlyViewedRecord,
  type Client,
  type RecentlyViewedItem,
} from '@bholtav/api-client';
import { apiError } from '@/lib/api-error';

export type RecentlyViewedResult =
  { ok: true; items: readonly RecentlyViewedItem[] } | { ok: false; key: string };

/** The caller's recently viewed listings (newest first, public ones only, at most 50). */
export async function loadRecentlyViewed(client: Client): Promise<RecentlyViewedResult> {
  try {
    const { data, error } = await recentlyViewedList({ client });
    return data === undefined
      ? { ok: false, key: apiError(error).key }
      : { ok: true, items: data.items };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Records that the caller opened a listing. Failures are ignored: it is only a history. */
export async function recordView(client: Client, listingId: string): Promise<void> {
  try {
    await recentlyViewedRecord({ client, body: { listingId } });
  } catch {
    // Offline or rate limited: the view is simply not recorded.
  }
}

/** Clears the caller's history on every device. */
export async function clearRecentlyViewed(client: Client): Promise<string | null> {
  try {
    const { error, response } = await recentlyViewedClear({ client });
    return response?.ok === true ? null : apiError(error).key;
  } catch (thrown) {
    return apiError(thrown).key;
  }
}
