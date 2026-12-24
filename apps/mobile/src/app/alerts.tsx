import {
  goBack,
  openChat,
  openListing,
  openMyListings,
  openOrder,
  openPayout,
  openSearch,
} from '@/lib/navigation';
import { AlertsScreen } from '@/screens/alerts-screen';

/** Alerts (`/alerts`): the notification center. */
export default function AlertsRoute() {
  return (
    <AlertsScreen
      onOpenSearch={openSearch}
      onOpenListing={openListing}
      onOpenChat={openChat}
      onOpenOrder={openOrder}
      onOpenMyListings={openMyListings}
      onOpenPayout={openPayout}
      onBack={goBack}
    />
  );
}
