import { pageMetadata } from '@/lib/i18n/metadata';
import { isOrderRole } from '@/lib/orders/orders';
import { OrdersScreen } from '@/screens/OrdersScreen';

/** "My orders": signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('orders.title', { noindex: true });

export default async function OrdersPage({ searchParams }: PageProps<'/orders'>) {
  const { role } = await searchParams;
  return <OrdersScreen initialRole={isOrderRole(role) ? role : 'buyer'} />;
}
