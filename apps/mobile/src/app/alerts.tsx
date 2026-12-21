import { goBack, openListing, openSearch } from '@/lib/navigation';
import { AlertsScreen } from '@/screens/alerts-screen';

/** Alerts (`/alerts`): in-app notifications. */
export default function AlertsRoute() {
  return <AlertsScreen onOpenSearch={openSearch} onOpenListing={openListing} onBack={goBack} />;
}
