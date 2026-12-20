import { type ApiErrorInfo, readApiError } from '@bholtav/i18n';
import { useCallback } from 'react';
import { useI18n } from '@/lib/i18n/i18n-context';

/** Thrown by query functions so TanStack Query sees a failure; keeps the API error body. */
export class ApiRequestError extends Error {
  constructor(
    readonly body: unknown,
    readonly status: number | undefined,
  ) {
    super(status === undefined ? 'API unreachable' : `API error ${String(status)}`);
    this.name = 'ApiRequestError';
  }
}

export interface ShownApiError {
  info: ApiErrorInfo;
  /** Translated text for the whole error. */
  message: string;
  /** Translated text per field path (e.g. `email`), for forms. */
  fieldMessages: Readonly<Record<string, string>>;
}

/** Turns an API error (or an ApiRequestError, or a network TypeError) into translated text. */
export function useApiErrorReader(): (error: unknown) => ShownApiError {
  const { known, translateCode } = useI18n();
  return useCallback(
    (error: unknown) => {
      const body = error instanceof ApiRequestError ? error.body : error;
      const info = readApiError(body, known);
      const fieldMessages: Record<string, string> = {};
      for (const [path, key] of Object.entries(info.fields))
        fieldMessages[path] = translateCode(key);
      return { info, message: translateCode(info.key), fieldMessages };
    },
    [known, translateCode],
  );
}
