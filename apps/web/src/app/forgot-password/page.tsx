import { pageMetadata } from '@/lib/i18n/metadata';
import { ForgotPasswordScreen } from '@/screens/ForgotPasswordScreen';

/** Open to everyone (RouteGuard: from sign-in and from Settings), client-rendered, never indexed. */
export const generateMetadata = pageMetadata('auth.forgot.title', { noindex: true });

export default async function ForgotPasswordPage({ searchParams }: PageProps<'/forgot-password'>) {
  const { email } = await searchParams;
  const initialEmail = Array.isArray(email) ? email[0] : email;
  return <ForgotPasswordScreen initialEmail={initialEmail ?? ''} />;
}
