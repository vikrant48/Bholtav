import { pageMetadata } from '@/lib/i18n/metadata';
import { SellNewScreen } from '@/screens/SellNewScreen';

export const generateMetadata = pageMetadata('sell.title', { noindex: true });

export default function SellNewPage() {
  return <SellNewScreen />;
}
