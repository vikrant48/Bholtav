import { createTranslator, hasMessage, type MessageParams, type Translate } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { type AppMessageKey, appCatalogs } from './catalogs';

export interface I18n {
  language: SupportedLanguage;
  /** Text for a key the app defines. */
  t: (key: AppMessageKey, params?: MessageParams) => string;
  /** Text for a code that arrives at runtime (validation issues, API errors). */
  translateCode: Translate;
  /** Whether a runtime code has text (for readApiError). */
  known: (key: string) => boolean;
  /** Switches the language now and remembers it on this device. */
  setLanguage: (language: SupportedLanguage) => void;
  /** Uses the profile's language unless the user picked one on this device. */
  applyProfileLanguage: (language: SupportedLanguage) => void;
}

const I18nContext = createContext<I18n | null>(null);

const known = (key: string) => hasMessage(appCatalogs, key);

export interface I18nProviderProps {
  initialLanguage: SupportedLanguage;
  /** True when `initialLanguage` is the user's own choice saved on this device. */
  hasSavedChoice: boolean;
  /** Persists a choice (secure storage in production). Failures are ignored. */
  onSaveChoice: (language: SupportedLanguage) => Promise<void>;
  children: ReactNode;
}

export function I18nProvider({
  initialLanguage,
  hasSavedChoice,
  onSaveChoice,
  children,
}: I18nProviderProps) {
  const [language, setLanguageState] = useState(initialLanguage);
  const [saved, setSaved] = useState(hasSavedChoice);

  const setLanguage = useCallback(
    (next: SupportedLanguage) => {
      setLanguageState(next);
      setSaved(true);
      onSaveChoice(next).catch(() => {
        // Not remembered on this device; the profile still carries the choice.
      });
    },
    [onSaveChoice],
  );

  const applyProfileLanguage = useCallback(
    (next: SupportedLanguage) => {
      if (!saved) setLanguageState(next);
    },
    [saved],
  );

  const value = useMemo<I18n>(() => {
    const translate = createTranslator(language, appCatalogs);
    return {
      language,
      t: translate,
      translateCode: translate,
      known,
      setLanguage,
      applyProfileLanguage,
    };
  }, [language, setLanguage, applyProfileLanguage]);

  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const i18n = useContext(I18nContext);
  if (i18n === null) throw new Error('useI18n must be used inside <I18nProvider>');
  return i18n;
}
