import type { Metadata } from 'next';
import type { AppMessageKey } from './catalogs';
import { getServerTranslator } from './server';

/**
 * `generateMetadata` for a page titled with a message key. Sign-in and account pages pass
 * `noindex` so search engines never list them.
 */
export function pageMetadata(
  titleKey: AppMessageKey,
  options: { noindex?: boolean } = {},
): () => Promise<Metadata> {
  return async () => {
    const t = await getServerTranslator();
    return {
      title: t(titleKey),
      ...(options.noindex === true ? { robots: { index: false, follow: false } } : {}),
    };
  };
}
