import { apiErrorResponseSchema, validationErrorResponseSchema } from '@bholtav/validation';

/** What a screen needs to show an API error: one message key + per-field keys for forms. */
export interface ApiErrorInfo {
  /** A message key to translate (always has text in the shared catalog). */
  readonly key: string;
  /** For 400 validation errors: message key per field path (e.g. `device.installationId`). */
  readonly fields: Readonly<Record<string, string>>;
  /** For 429: seconds until the request may be retried. */
  readonly retryAfterSeconds?: number;
}

/** Generic texts used when an error has no more specific key. */
export const GENERIC_ERROR_KEY = 'common.error.unexpected';
export const NETWORK_ERROR_KEY = 'common.error.network';

/**
 * Reads an error body from the API (`error` of a generated client call) into message keys.
 * `known(key)` says whether the app has text for a key; unknown keys become the generic message,
 * so a new server-side code never shows as a raw key.
 */
export function readApiError(error: unknown, known: (key: string) => boolean): ApiErrorInfo {
  const validation = validationErrorResponseSchema.safeParse(error);
  if (validation.success) {
    const fields: Record<string, string> = {};
    for (const issue of validation.data.issues) {
      const path = issue.path.join('.');
      if (!(path in fields))
        fields[path] = known(issue.message) ? issue.message : 'validation.invalid';
    }
    const first = validation.data.issues[0]?.message;
    return { key: first !== undefined && known(first) ? first : 'validation.invalid', fields };
  }
  const api = apiErrorResponseSchema.safeParse(error);
  if (api.success) {
    return {
      key: known(api.data.message) ? api.data.message : GENERIC_ERROR_KEY,
      fields: {},
      ...(api.data.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: api.data.retryAfterSeconds }),
    };
  }
  // fetch() rejects with a TypeError when the network is down.
  if (error instanceof TypeError) return { key: NETWORK_ERROR_KEY, fields: {} };
  return { key: GENERIC_ERROR_KEY, fields: {} };
}
