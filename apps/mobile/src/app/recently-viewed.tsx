import { goBack, openListing } from '@/lib/navigation';
import { RecentlyViewedScreen } from '@/screens/recently-viewed-screen';

/** Recently viewed (`/recently-viewed`). */
export default function RecentlyViewedRoute() {
  return <RecentlyViewedScreen onOpenListing={openListing} onBack={goBack} />;
}
