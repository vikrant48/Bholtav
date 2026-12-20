import { router, useLocalSearchParams } from 'expo-router';
import { isMyListingsTab } from '@/lib/sell/queries';
import { MyListingsScreen } from '@/screens/my-listings-screen';

/** "My listings" (`/my-listings?status=<tab>`). */
export default function MyListingsRoute() {
  const { status } = useLocalSearchParams<{ status?: string }>();
  return (
    <MyListingsScreen
      initialTab={isMyListingsTab(status) ? status : 'all'}
      onOpen={(id) => {
        router.push({ pathname: '/sell/[id]', params: { id } });
      }}
      onSell={() => {
        router.push('/sell/new');
      }}
      onBack={() => {
        router.back();
      }}
    />
  );
}
