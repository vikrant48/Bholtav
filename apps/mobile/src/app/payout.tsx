import { goBack } from '@/lib/navigation';
import { PayoutScreen } from '@/screens/payout-screen';

/** Secure Pay setup for sellers (`/payout`): KYC form, status and the Secure Pay switch. */
export default function PayoutRoute() {
  return <PayoutScreen onBack={goBack} />;
}
