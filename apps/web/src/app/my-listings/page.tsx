import { pageMetadata } from '@/lib/i18n/metadata';
import { isMyListingTab } from '@/lib/sell/my-listings';
import { MyListingsScreen } from '@/screens/MyListingsScreen';

export const generateMetadata = pageMetadata('myListings.title', { noindex: true });

export default async function MyListingsPage({ searchParams }: PageProps<'/my-listings'>) {
  const { tab } = await searchParams;
  return <MyListingsScreen initialTab={isMyListingTab(tab) ? tab : 'all'} />;
}
