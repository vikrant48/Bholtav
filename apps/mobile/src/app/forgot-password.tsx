import { useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/navigation';
import { ForgotPasswordScreen } from '@/screens/forgot-password-screen';

/**
 * "Forgot password?" (`/forgot-password?email=…`): emails a link to choose a new password on the
 * website. Not in the `(auth)` group and not protected (see the root layout), so it opens both
 * signed out (email sign-in) and signed in (Settings → Change password).
 */
export default function ForgotPasswordRoute() {
  const { email } = useLocalSearchParams<{ email?: string }>();
  return <ForgotPasswordScreen initialEmail={email ?? ''} onBack={goBack} />;
}
