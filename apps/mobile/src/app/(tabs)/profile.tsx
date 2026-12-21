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
