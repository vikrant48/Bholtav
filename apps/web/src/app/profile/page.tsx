import { pageMetadata } from '@/lib/i18n/metadata';
import { AccountScreen } from '@/screens/AccountScreen';

export const generateMetadata = pageMetadata('tabs.profile', { noindex: true });

export default function ProfilePage() {
  return <AccountScreen />;
}
