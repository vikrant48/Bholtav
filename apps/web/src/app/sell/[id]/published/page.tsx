import { pageMetadata } from '@/lib/i18n/metadata';
import { SellPublishedScreen } from '@/screens/SellPublishedScreen';

export const generateMetadata = pageMetadata('sell.published.title', { noindex: true });

export default function SellPublishedPage() {
  return <SellPublishedScreen />;
}
