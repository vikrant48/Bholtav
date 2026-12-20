import { listingsUpdate, type Client, type MyListing } from '@bholtav/api-client';
import type { ListingPatch } from '@bholtav/validation';
import { apiError } from '@/lib/api-error';
import type { SaveOutcome } from './draft-saver';

/** PATCH /v1/listings/{id} with the changed fields, as a DraftSaver outcome. */
export async function saveListing(
  client: Client,
  id: string,
  patch: ListingPatch,
): Promise<SaveOutcome<MyListing>> {
  try {
    const { data, error } = await listingsUpdate({ client, path: { id }, body: patch });
    if (data !== undefined) return { ok: true, listing: data };
    const info = apiError(error);
    return { ok: false, key: info.key, fields: info.fields };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key, fields: {} };
  }
}

/** The raw `message` code of an API error body (also codes the website has no text for). */
export function errorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { message } = error as { message?: unknown };
  return typeof message === 'string' ? message : null;
}
