import { type Catalog, type MessageKey, mergeCatalogs, sharedCatalogs } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { type AppOnlyMessageKey, appEn } from './app-en';
import { appHi } from './app-hi';

/** Every key the app can show. */
export type AppMessageKey = MessageKey | AppOnlyMessageKey;

/**
 * Per-language app texts: the shared catalogs plus the app's own. To add a language, add its
 * shared catalog in @bholtav/i18n and an `app-<code>.ts` here; screens need no change.
 */
const appCatalogsByLanguage: Readonly<Record<SupportedLanguage, Catalog>> = {
  en: appEn,
  hi: appHi,
};

export const appCatalogs = mergeCatalogs(sharedCatalogs, appCatalogsByLanguage);
