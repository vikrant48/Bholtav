import type { Metadata } from 'next';
import type { CategoryTreeNode, HomeFeed } from '@bholtav/validation';
import { getServerTranslator } from '@/lib/i18n/server';
import { absoluteUrl } from '@/lib/seo/site-url';
import { getCategoryTree, getHomeFeed } from '@/lib/server/api';
import { getBuyerLocation } from '@/lib/server/buyer-location';
import { HomeScreen } from '@/screens/HomeScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerTranslator();
  return {
    alternates: { canonical: absoluteUrl('/') },
    openGraph: {
      type: 'website',
      title: `${t('app.name')} – ${t('app.tagline')}`,
      description: t('app.tagline'),
      url: absoluteUrl('/'),
      siteName: t('app.name'),
    },
  };
}

/**
 * Public home page, server-rendered for search engines with the visitor's saved location. A
 * failing API does not break the page: the feed is then loaded in the browser.
 */
export default async function HomePage() {
  const location = await getBuyerLocation();
  const [feed, categories] = await Promise.all([
    getHomeFeed(location).catch((): HomeFeed | null => null),
    getCategoryTree().catch((): CategoryTreeNode[] => []),
  ]);
  return <HomeScreen initialFeed={feed} categories={categories} location={location} />;
}
