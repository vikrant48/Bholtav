import { isSupportedLanguage, matchLanguage } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/**
 * The language to start with, before the profile is known: the user's saved choice, else the
 * device language (if supported), else English. Once signed in, the profile's preferred language
 * is applied when there is no saved choice (see I18nProvider.applyProfileLanguage).
 */
export function resolveInitialLanguage(
  saved: string | null,
  deviceTags: readonly string[],
): { language: SupportedLanguage; saved: boolean } {
  if (isSupportedLanguage(saved)) return { language: saved, saved: true };
  return { language: matchLanguage(deviceTags), saved: false };
}

export function loadSavedLanguage(storage: KeyValueStore): Promise<string | null> {
  return storage.get(StorageKey.Language);
}

export function saveLanguage(storage: KeyValueStore, language: SupportedLanguage): Promise<void> {
  return storage.set(StorageKey.Language, language);
}
