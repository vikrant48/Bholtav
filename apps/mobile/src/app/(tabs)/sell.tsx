import { router } from 'expo-router';
import { SellEntryScreen } from '@/screens/sell-entry-screen';

export default function SellRoute() {
  return (
    <SellEntryScreen
      onStart={() => {
        router.push('/sell/new');
      }}
      onOpenDraft={(id) => {
        router.push({ pathname: '/sell/[id]', params: { id } });
      }}
      onMyListings={() => {
        router.push('/my-listings');
      }}
    />
  );
}
