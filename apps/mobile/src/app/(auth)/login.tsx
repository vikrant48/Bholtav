import { router } from 'expo-router';
import { Platform } from 'react-native';
import { env } from '@/lib/env';
import { googleConfigForPlatform } from '@/lib/google-config';
import { LoginScreen } from '@/screens/login-screen';

const google = googleConfigForPlatform(
  {
    android: env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
    ios: env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    web: env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  },
  Platform.OS,
);

export default function LoginRoute() {
  return (
    <LoginScreen
      google={google}
      onPhone={
        env.EXPO_PUBLIC_PHONE_SIGN_IN
          ? () => {
              router.push('/phone');
            }
          : undefined
      }
      onEmail={() => {
        router.push('/email');
      }}
    />
  );
}
