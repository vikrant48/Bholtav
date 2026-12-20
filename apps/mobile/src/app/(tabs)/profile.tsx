import { router } from 'expo-router';
import { AccountScreen } from '@/screens/account-screen';

export default function ProfileRoute() {
  return (
    <AccountScreen
      onEditProfile={() => {
        router.push('/profile-edit');
      }}
    />
  );
}
