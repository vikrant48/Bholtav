import { router } from 'expo-router';
import { ProfileEditScreen } from '@/screens/profile-edit-screen';

export default function ProfileEditRoute() {
  return (
    <ProfileEditScreen
      onDone={() => {
        router.back();
      }}
    />
  );
}
