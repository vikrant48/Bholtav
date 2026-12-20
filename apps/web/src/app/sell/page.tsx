import { pageMetadata } from '@/lib/i18n/metadata';
import { SellEntryScreen } from '@/screens/SellEntryScreen';

export const generateMetadata = pageMetadata('tabs.sell', { noindex: true });

export default function SellPage() {
  return <SellEntryScreen />;
}
