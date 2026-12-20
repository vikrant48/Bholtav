import { pageMetadata } from '@/lib/i18n/metadata';
import { PlaceholderScreen } from '@/screens/PlaceholderScreen';

export const generateMetadata = pageMetadata('tabs.sell', { noindex: true });

export default function SellPage() {
  return <PlaceholderScreen title="tabs.sell" body="sell.placeholder" />;
}
