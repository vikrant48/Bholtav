import type { Client } from '@bholtav/api-client';
import { adminSession } from './session';

/**
 * The API client for every admin page: this site's origin (`/v1/*` is proxied to the API), bearer access
 * token from memory, refresh once and retry on a 401. Pass it as `{ client: adminClient }` to the
 * generated SDK functions and read the result with `unwrap`.
 */
export const adminClient: Client = adminSession.client;

/** An API error: `code` is the stable error code (`admin.*`, `validation.*`, …). */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  /** Other fields of the error body (`retryAt`, `until`, `retryAfterSeconds`, …). */
  readonly details?: Record<string, unknown>;

  constructor(code: string, status: number, details?: Record<string, unknown>) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

/** Code used when the API could not be reached or answered without an error body. */
export const NETWORK_ERROR_CODE = 'network.unreachable';
export const UNKNOWN_ERROR_CODE = 'unknown';

/** Turns an SDK error body (or a thrown network error) into an ApiError. */
export function toApiError(error: unknown, status: number): ApiError {
  if (error instanceof ApiError) return error;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { message, ...rest } = error as Record<string, unknown>;
    if (typeof message === 'string' && status > 0) {
      const details = Object.fromEntries(
        Object.entries(rest).filter(([key]) => key !== 'statusCode' && key !== 'error'),
      );
      return new ApiError(message, status, Object.keys(details).length > 0 ? details : undefined);
    }
  }
  return new ApiError(status === 0 ? NETWORK_ERROR_CODE : UNKNOWN_ERROR_CODE, status);
}

/** The shape every generated SDK function resolves to (without `throwOnError`). */
export interface SdkResult<T> {
  data?: T;
  error?: unknown;
  response?: Response;
}

/**
 * Returns the data of a successful SDK call, or throws an ApiError (for TanStack Query's `error`).
 * `204 No Content` answers resolve to undefined.
 */
export function unwrap<T>(result: SdkResult<T>): T {
  const status = result.response?.status ?? 0;
  if (result.error !== undefined || result.response?.ok !== true) {
    throw toApiError(result.error, status);
  }
  return result.data as T;
}
