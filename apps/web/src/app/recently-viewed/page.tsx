import { pageMetadata } from '@/lib/i18n/metadata';
import { RecentlyViewedScreen } from '@/screens/RecentlyViewedScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('recentlyViewed.title', { noindex: true });

export default function RecentlyViewedPage() {
  return <RecentlyViewedScreen />;
}
