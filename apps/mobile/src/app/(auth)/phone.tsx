import { Redirect, router } from 'expo-router';
import { useAuthFlow } from '@/lib/auth/auth-flow';
import { env } from '@/lib/env';
import { PhoneScreen } from '@/screens/phone-screen';

export default function PhoneRoute() {
  const { setChallenge } = useAuthFlow();
  // Phone sign-in is off until SMS is set up (brief 8.27): a deep link goes to the other options.
  if (!env.EXPO_PUBLIC_PHONE_SIGN_IN) return <Redirect href="/login" />;
  return (
    <PhoneScreen
      onCodeSent={(phone, resendAfterSeconds) => {
        setChallenge({ phone, resendAfterSeconds });
        router.push('/otp');
      }}
      onBack={() => {
        router.back();
      }}
    />
  );
}
