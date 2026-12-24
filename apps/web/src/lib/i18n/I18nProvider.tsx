'use client';

import { createTranslator, type MessageParams } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { formatDate, intlLocale } from '@/lib/sell/format';
import { isKnownMessage, webCatalogs, type AppMessageKey } from './catalogs';

export interface I18nContextValue {
  language: SupportedLanguage;
  /** True once the user has chosen a language (or one was saved earlier). */
  hasSavedChoice: boolean;
  /** Text for a key the code knows at compile time. */
  t: (key: AppMessageKey, params?: MessageParams) => string;
  /** Text for a code from the API or a validation issue; unknown codes get a generic text. */
  translateCode: (code: string, fallback?: AppMessageKey) => string;
  /**
   * Text for an API error with an optional time to try again (new-account limits, Step 19): the
   * code's `.retry` text with `{{time}}` when there is one and a time; for a suspension with an end
   * (Step 20) the code's `.until` text with `{{date}}`; otherwise `translateCode`.
   */
  translateError: (error: {
    key: string;
    retryAt?: string | null;
    until?: string | null;
  }) => string;
  /** Switches every text at once and remembers the choice. */
  setLanguage: (language: SupportedLanguage) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  initialLanguage: SupportedLanguage;
  initialSaved: boolean;
  /** Called after a switch, e.g. to save a cookie and re-render server components. */
  onLanguageChange?: (language: SupportedLanguage) => void;
  children: ReactNode;
}

export function I18nProvider({
  initialLanguage,
  initialSaved,
  onLanguageChange,
  children,
}: I18nProviderProps) {
  const [language, setLanguageState] = useState(initialLanguage);
  const [hasSavedChoice, setHasSavedChoice] = useState(initialSaved);

  const setLanguage = useCallback(
    (next: SupportedLanguage) => {
      setLanguageState(next);
      setHasSavedChoice(true);
      if (typeof document !== 'undefined') document.documentElement.lang = next;
      onLanguageChange?.(next);
    },
    [onLanguageChange],
  );

  const value = useMemo<I18nContextValue>(() => {
    const translate = createTranslator(language, webCatalogs);
    return {
      language,
      hasSavedChoice,
      t: (key, params) => translate(key, params),
      translateCode: (code, fallback = 'validation.invalid') =>
        translate(isKnownMessage(code) ? code : fallback),
      translateError: ({ key, retryAt, until }) => {
        const untilKey = `${key}.until`;
        if (until !== undefined && until !== null && isKnownMessage(untilKey)) {
          return translate(untilKey, { date: formatDate(until, language) });
        }
        const retryKey = `${key}.retry`;
        if (retryAt === undefined || retryAt === null || !isKnownMessage(retryKey)) {
          return translate(isKnownMessage(key) ? key : 'validation.invalid');
        }
        const time = translate('moderation.retry_time', {
          date: formatDate(retryAt, language),
          time: new Intl.DateTimeFormat(intlLocale(language), {
            hour: 'numeric',
            minute: '2-digit',
          }).format(new Date(retryAt)),
        });
        return translate(retryKey, { time });
      },
      setLanguage,
    };
  }, [language, hasSavedChoice, setLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (value === null) throw new Error('useI18n must be used inside <I18nProvider>');
  return value;
}
