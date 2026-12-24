import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/i18n/metadata';
import { CheckoutScreen } from '@/screens/CheckoutScreen';

const baseMetadata = pageMetadata('pay.title', { noindex: true });

/** Never indexed, and the checkout token in the URL is never sent on as a referrer. */
export async function generateMetadata(): Promise<Metadata> {
  return { ...(await baseMetadata()), referrer: 'no-referrer' };
}

/**
 * The Secure Pay checkout page (`/pay/<orderId>?token=…[&return=app]`). It needs no website session:
 * the short-lived checkout token identifies the order (the mobile app opens this page in a browser
 * and gets the buyer back through its `bhavbol://` link).
 */
export default async function PayPage({ params, searchParams }: PageProps<'/pay/[orderId]'>) {
  const [{ orderId }, query] = await Promise.all([params, searchParams]);
  const token = typeof query.token === 'string' ? query.token : '';
  return (
    <CheckoutScreen
      key={`${orderId}:${token}`}
      orderId={orderId}
      token={token}
      returnToApp={query.return === 'app'}
    />
  );
}
