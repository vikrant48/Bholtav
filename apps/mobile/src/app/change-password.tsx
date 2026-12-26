import { goBack, openForgotPassword } from '@/lib/navigation';
import { ChangePasswordScreen } from '@/screens/change-password-screen';

/** Change password (`/change-password`), from Settings for accounts with a password. */
export default function ChangePasswordRoute() {
  return <ChangePasswordScreen onBack={goBack} onForgotPassword={openForgotPassword} />;
}
