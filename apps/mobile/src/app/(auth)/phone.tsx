import { router } from 'expo-router';
import { useAuthFlow } from '@/lib/auth/auth-flow';
import { PhoneScreen } from '@/screens/phone-screen';

export default function PhoneRoute() {
  const { setChallenge } = useAuthFlow();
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
