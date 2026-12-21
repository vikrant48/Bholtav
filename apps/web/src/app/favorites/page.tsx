import { pageMetadata } from '@/lib/i18n/metadata';
import { FavoritesScreen } from '@/screens/FavoritesScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('favorites.title', { noindex: true });

export default function FavoritesPage() {
  return <FavoritesScreen />;
}
