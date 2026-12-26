import '../global.css';

import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { CenteredMessage } from '@/components/centered-message';
import { AppProviders } from '@/lib/app-providers';
import { appServices } from '@/lib/app-services';
import { useAuth } from '@/lib/auth/auth-context';
import { routeGuards } from '@/lib/auth/auth-state';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useOnboarding } from '@/lib/onboarding';
import { createQueryClient } from '@/lib/query-client';
import { ServicesProvider } from '@/lib/services';

// Keep the splash screen up until the stored session has been checked.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { status, retry } = useAuth();
  const { done: onboardingDone } = useOnboarding();
  const { t } = useI18n();

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  if (status === 'loading') return null;
  if (status === 'offline') {
    return (
      <CenteredMessage
        message={t('common.error.offline_session')}
        actionLabel={t('common.retry')}
        onAction={retry}
      />
    );
  }

  const guards = routeGuards(status, onboardingDone);
  // Order matters: with a guard off, its screens disappear and the first available one shows.
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={guards.onboarding}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={guards.auth}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={guards.profileSetup}>
        <Stack.Screen name="profile-setup" />
      </Stack.Protected>
      <Stack.Protected guard={guards.app}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="profile-edit" options={{ presentation: 'modal' }} />
        <Stack.Screen name="sell/new" />
        <Stack.Screen name="sell/[id]" />
        <Stack.Screen name="sell/published" options={{ gestureEnabled: false }} />
        <Stack.Screen name="my-listings" />
        <Stack.Screen name="item/[slug]" />
        <Stack.Screen name="c/[slug]" />
        <Stack.Screen name="city/[slug]/index" />
        <Stack.Screen name="city/[slug]/[category]" />
        <Stack.Screen name="favorites" />
        <Stack.Screen name="saved-searches" />
        <Stack.Screen name="alerts" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="notification-settings" />
        <Stack.Screen name="recently-viewed" />
        <Stack.Screen name="blocked-users" />
        <Stack.Screen name="chats/[id]" />
        <Stack.Screen name="orders/index" />
        <Stack.Screen name="orders/[id]" />
        <Stack.Screen name="payout" />
        <Stack.Screen name="user/[id]" />
        <Stack.Screen name="change-password" />
      </Stack.Protected>
      {/* Signed out (email sign-in) and signed in (Change password). Last, so it never becomes the
          first available screen when a guard changes. */}
      <Stack.Screen name="forgot-password" />
    </Stack>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(createQueryClient);

  return (
    <QueryClientProvider client={queryClient}>
      <ServicesProvider services={appServices}>
        <AppProviders>
          <StatusBar style="auto" />
          <RootNavigator />
        </AppProviders>
      </ServicesProvider>
    </QueryClientProvider>
  );
}
