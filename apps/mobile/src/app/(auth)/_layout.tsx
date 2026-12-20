import { Stack } from 'expo-router';
import { AuthFlowProvider } from '@/lib/auth/auth-flow';

export const unstable_settings = { initialRouteName: 'login' };

export default function AuthLayout() {
  return (
    <AuthFlowProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" />
        <Stack.Screen name="phone" />
        <Stack.Screen name="otp" />
        <Stack.Screen name="email" />
      </Stack>
    </AuthFlowProvider>
  );
}
