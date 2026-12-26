import { pageMetadata } from '@/lib/i18n/metadata';
import { ChangePasswordScreen } from '@/screens/ChangePasswordScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('settings.password.title', { noindex: true });

export default function ChangePasswordPage() {
  return <ChangePasswordScreen />;
}
