import { pageMetadata } from '@/lib/i18n/metadata';
import { OrderScreen } from '@/screens/OrderScreen';

/** One order: its buyer and seller only (RouteGuard + the API), client-rendered, never indexed. */
export const generateMetadata = pageMetadata('order.title', { noindex: true });

export default async function OrderPage({ params }: PageProps<'/orders/[id]'>) {
  const { id } = await params;
  return <OrderScreen key={id} orderId={id} />;
}
