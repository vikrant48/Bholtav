import { type ApiErrorInfo, readApiError, type Translate } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { useCallback } from 'react';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText } from '@/lib/offers/format';
import { formatDate } from '@/lib/sell/format';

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

/**
 * The text for a code with an optional time to try again (new-account limits, Step 19): the
 * `<code>.retry` text with `{{time}}` when the catalog has it, else the plain text.
 */
export function limitMessage(
  code: string,
  retryAt: string | null,
  known: (key: string) => boolean,
  translateCode: Translate,
  language: SupportedLanguage,
): string {
  const retryKey = `${code}.retry`;
  return retryAt !== null && known(retryKey)
    ? translateCode(retryKey, { time: deadlineText(retryAt, language) })
    : translateCode(code);
}

/**
 * The text of an API error: a suspension with an end (Step 20) shows `<code>.until` with
 * `{{date}}`; a limit with a time to try again shows `<code>.retry` (see `limitMessage`).
 */
export function errorMessage(
  info: Pick<ApiErrorInfo, 'key' | 'retryAt' | 'until'>,
  known: (key: string) => boolean,
  translateCode: Translate,
  language: SupportedLanguage,
): string {
  const untilKey = `${info.key}.until`;
  if (info.until !== undefined && known(untilKey)) {
    return translateCode(untilKey, { date: formatDate(info.until, language) });
  }
  return limitMessage(info.key, info.retryAt ?? null, known, translateCode, language);
}

/** Turns an API error (or an ApiRequestError, or a network TypeError) into translated text. */
export function useApiErrorReader(): (error: unknown) => ShownApiError {
  const { known, translateCode, language } = useI18n();
  return useCallback(
    (error: unknown) => {
      const body = error instanceof ApiRequestError ? error.body : error;
      const info = readApiError(body, known);
      const fieldMessages: Record<string, string> = {};
      for (const [path, key] of Object.entries(info.fields))
        fieldMessages[path] = translateCode(key);
      return {
        info,
        message: errorMessage(info, known, translateCode, language),
        fieldMessages,
      };
    },
    [known, translateCode, language],
  );
}
