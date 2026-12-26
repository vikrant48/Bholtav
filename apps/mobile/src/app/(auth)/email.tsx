import { router } from 'expo-router';
import { openForgotPassword } from '@/lib/navigation';
import { EmailScreen } from '@/screens/email-screen';

export default function EmailRoute() {
  return (
    <EmailScreen
      onBack={() => {
        router.back();
      }}
      onForgotPassword={openForgotPassword}
    />
  );
}
