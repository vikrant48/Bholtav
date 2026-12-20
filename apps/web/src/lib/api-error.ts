import { readApiError, type ApiErrorInfo } from '@bholtav/i18n';
import { isKnownMessage } from './i18n/catalogs';

/** Reads the `error` of an SDK call (or a thrown network error) into message keys. */
export function apiError(error: unknown): ApiErrorInfo {
  return readApiError(error, isKnownMessage);
}
