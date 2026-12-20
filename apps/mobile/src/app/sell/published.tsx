import { router } from 'expo-router';
import { SellPublishedScreen } from '@/screens/sell-published-screen';

export default function SellPublishedRoute() {
  return (
    <SellPublishedScreen
      onMyListings={() => {
        router.replace({ pathname: '/my-listings', params: { status: 'pending_review' } });
      }}
      onSellAnother={() => {
        router.replace('/sell/new');
      }}
    />
  );
}
