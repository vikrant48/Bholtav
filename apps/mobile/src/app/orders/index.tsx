import { goBack, openOrder } from '@/lib/navigation';
import { OrdersScreen } from '@/screens/orders-screen';

/** "My orders" (`/orders`): Buying and Selling. */
export default function OrdersRoute() {
  return (
    <OrdersScreen
      onOpenOrder={(orderId) => {
        openOrder(orderId);
      }}
      onBack={goBack}
    />
  );
}
