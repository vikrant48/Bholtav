import { createTranslator, type Translate } from '@bholtav/i18n';
import { cookies, headers } from 'next/headers';
import { webCatalogs } from './catalogs';
import { LANGUAGE_COOKIE, pickInitialLanguage, type InitialLanguage } from './language';

/** Language of the current request (server components only). */
export async function getRequestLanguage(): Promise<InitialLanguage> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  return pickInitialLanguage(
    cookieStore.get(LANGUAGE_COOKIE)?.value,
    headerList.get('accept-language'),
  );
}

/** Translator for the current request (server components and metadata). */
export async function getServerTranslator(): Promise<Translate> {
  const { language } = await getRequestLanguage();
  return createTranslator(language, webCatalogs);
}
