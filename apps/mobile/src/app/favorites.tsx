import { goBack, openListing } from '@/lib/navigation';
import { FavoritesScreen } from '@/screens/favorites-screen';

/** Favourites (`/favorites`). */
export default function FavoritesRoute() {
  return <FavoritesScreen onOpenListing={openListing} onBack={goBack} />;
}
