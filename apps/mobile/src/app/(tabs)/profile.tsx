import { router } from 'expo-router';
import { AccountScreen } from '@/screens/account-screen';

export default function ProfileRoute() {
  return (
    <AccountScreen
      onEditProfile={() => {
        router.push('/profile-edit');
      }}
      onMyListings={() => {
        router.push('/my-listings');
      }}
      onMyOrders={() => {
        router.push('/orders');
      }}
      onPayout={() => {
        router.push('/payout');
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
      onNotificationSettings={() => {
        router.push('/notification-settings');
      }}
      onBlockedUsers={() => {
        router.push('/blocked-users');
      }}
    />
  );
}
