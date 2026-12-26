import { router } from 'expo-router';
import { goBack } from '@/lib/navigation';
import { SettingsScreen } from '@/screens/settings-screen';

/** Settings (`/settings`): account, language, theme, notifications, privacy, sign-out. */
export default function SettingsRoute() {
  return (
    <SettingsScreen
      onBack={goBack}
      onEditProfile={() => {
        router.push('/profile-edit');
      }}
      onChangePassword={() => {
        router.push('/change-password');
      }}
      onPayout={() => {
        router.push('/payout');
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
