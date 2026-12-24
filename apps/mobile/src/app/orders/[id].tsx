import * as Crypto from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { goBack, openChat, openListing } from '@/lib/navigation';
import { OrderScreen } from '@/screens/order-screen';

/**
 * One order (`/orders/<id>`; `?pay=1` opens the Secure Pay checkout at once). Also the app link
 * the checkout page returns to (`bhavbol://orders/<id>`) and where order pushes and alerts lead.
 */
export default function OrderRoute() {
  const { id, pay } = useLocalSearchParams<{ id: string; pay?: string }>();
  return (
    <OrderScreen
      key={id}
      orderId={id}
      autoPay={pay === '1'}
      onBack={goBack}
      onOpenChat={openChat}
      onOpenListing={openListing}
      newKey={Crypto.randomUUID}
    />
  );
}
