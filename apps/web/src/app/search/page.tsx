import { pageMetadata } from '@/lib/i18n/metadata';
import { PlaceholderScreen } from '@/screens/PlaceholderScreen';

export const generateMetadata = pageMetadata('tabs.search');

export default function SearchPage() {
  return <PlaceholderScreen title="tabs.search" body="search.placeholder" />;
}
