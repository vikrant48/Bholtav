import { pageMetadata } from '@/lib/i18n/metadata';
import { ProfileSetupScreen } from '@/screens/ProfileSetupScreen';

export const generateMetadata = pageMetadata('profile.setup.title', { noindex: true });

export default function ProfileSetupPage() {
  return <ProfileSetupScreen />;
}
