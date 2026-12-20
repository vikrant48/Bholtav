import { pageMetadata } from '@/lib/i18n/metadata';
import { ProfileEditScreen } from '@/screens/ProfileEditScreen';

export const generateMetadata = pageMetadata('profile.edit.title', { noindex: true });

export default function ProfileEditPage() {
  return <ProfileEditScreen />;
}
