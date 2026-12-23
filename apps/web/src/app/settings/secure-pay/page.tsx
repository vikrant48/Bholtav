import { pageMetadata } from '@/lib/i18n/metadata';
import { PayoutAccountScreen } from '@/screens/PayoutAccountScreen';

/** Secure Pay setup for sellers: signed-in only (RouteGuard), client-rendered, never indexed. */
export const generateMetadata = pageMetadata('payout.title', { noindex: true });

export default function SecurePaySettingsPage() {
  return <PayoutAccountScreen />;
}
