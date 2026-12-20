import { router } from 'expo-router';
import { EmailScreen } from '@/screens/email-screen';

export default function EmailRoute() {
  return (
    <EmailScreen
      onBack={() => {
        router.back();
      }}
    />
  );
}
