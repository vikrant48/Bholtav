import { Redirect, router } from 'expo-router';
import { useAuthFlow } from '@/lib/auth/auth-flow';
import { OtpScreen } from '@/screens/otp-screen';

export default function OtpRoute() {
  const { challenge } = useAuthFlow();
  // The phone number lives in memory only; without it (e.g. after a reload) start again.
  if (challenge === null) return <Redirect href="/phone" />;
  return (
    <OtpScreen
      phone={challenge.phone}
      resendAfterSeconds={challenge.resendAfterSeconds}
      onChangeNumber={() => {
        router.back();
      }}
    />
  );
}
