import { router } from 'expo-router';
import { AccountScreen } from '@/screens/account-screen';

export default function ProfileRoute() {
  return (
    <AccountScreen
      onSettings={() => {
        router.push('/settings');
      }}
      onMyListings={() => {
        router.push('/my-listings');
      }}
      onMyOrders={() => {
        router.push('/orders');
      }}
      onFavorites={() => {
        router.push('/favorites');
      }}
      onSavedSearches={() => {
        router.push('/saved-searches');
      }}
      onAlerts={() => {
        router.push('/alerts');
      }}
      onRecentlyViewed={() => {
        router.push('/recently-viewed');
      }}
    />
  );
}
