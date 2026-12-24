// Test helpers only: renders a screen inside the app's providers with fake services.
import { AuthSessionManager, type DeviceInfo } from '@bholtav/api-client';
import type { SupportedLanguage } from '@bholtav/validation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { AuthProvider, useAuth } from '@/lib/auth/auth-context';
import { BuyerLocationProvider, type LocationChoice } from '@/lib/buy/buyer-location';
import type { ChatSocketFactory } from '@/lib/chat/chat-socket';
import { ChatRealtimeProvider } from '@/lib/chat/realtime-context';
import type { PushPlatform } from '@/lib/notifications/push-platform';
import type { CheckoutLauncher } from '@/lib/orders/pay';
import { PushNotificationsProvider } from '@/lib/notifications/push-context';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import type { CurrentLocationResult } from '@/lib/location';
import { OnboardingProvider } from '@/lib/onboarding';
import { createRefreshTokenStore } from '@/lib/refresh-token-store';
import type { KeyValueStore } from '@/lib/secure-storage';
import { type AppServices, ServicesProvider } from '@/lib/services';
import { type ThemePreference, ThemePreferenceProvider } from '@/lib/theme-preference';
import { type FetchFn, memoryStorage } from './fake-api';

export const TEST_DEVICE: DeviceInfo = {
  installationId: 'test-installation-0001',
  platform: 'android',
  appVersion: '0.1.0',
};

export function createTestServices(options: {
  fetch: FetchFn;
  storage?: KeyValueStore;
  deviceLanguageTags?: readonly string[];
  /** Realtime connections (default: none, the app works without live updates). */
  chatSocket?: ChatSocketFactory;
  /** Push notifications (default: none, the app works without push). */
  push?: PushPlatform;
  /** Secure Pay checkout (default: none). */
  checkout?: CheckoutLauncher;
}): AppServices {
  const storage = options.storage ?? memoryStorage().storage;
  return {
    manager: new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: options.fetch,
      refreshTokens: createRefreshTokenStore(storage),
    }),
    storage,
    getDevice: () => Promise.resolve(TEST_DEVICE),
    deviceLanguageTags: () => options.deviceLanguageTags ?? ['en-IN'],
    ...(options.chatSocket === undefined ? {} : { chatSocket: options.chatSocket }),
    ...(options.push === undefined ? {} : { push: options.push }),
    ...(options.checkout === undefined ? {} : { checkout: options.checkout }),
  };
}

export function createTestQueryClient(): QueryClient {
  // gcTime: Infinity stops TanStack Query from leaving cache-cleanup timers running after a test.
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
}

/** Shows the auth status as text so tests can follow the state machine. */
export function AuthStatusProbe() {
  const { status } = useAuth();
  return <Text testID="auth-status">{status}</Text>;
}

export interface RenderAppOptions {
  services: AppServices;
  language?: SupportedLanguage;
  hasSavedChoice?: boolean;
  onSaveChoice?: (language: SupportedLanguage) => Promise<void>;
  onboardingDone?: boolean;
  queryClient?: QueryClient;
  /** The buyer's saved location choice (default: none saved). */
  buyerLocation?: LocationChoice | null;
  /** Reads the device position (default: permission denied). */
  locate?: () => Promise<CurrentLocationResult>;
  /** The saved theme choice (default: the device setting). */
  theme?: ThemePreference;
}

const locationDenied = (): Promise<CurrentLocationResult> => Promise.resolve({ status: 'denied' });

/** Renders `ui` inside the same providers as the app (minus the navigator). */
export async function renderApp(ui: ReactElement, options: RenderAppOptions) {
  const queryClient = options.queryClient ?? createTestQueryClient();
  const result = await render(
    <QueryClientProvider client={queryClient}>
      <ServicesProvider services={options.services}>
        <I18nProvider
          initialLanguage={options.language ?? 'en'}
          hasSavedChoice={options.hasSavedChoice ?? false}
          onSaveChoice={options.onSaveChoice ?? (() => Promise.resolve())}
        >
          <ThemePreferenceProvider
            initialPreference={options.theme ?? 'system'}
            storage={options.services.storage}
          >
            <OnboardingProvider
              initialDone={options.onboardingDone ?? true}
              storage={options.services.storage}
            >
              <AuthProvider>
                <BuyerLocationProvider
                  initialChoice={options.buyerLocation ?? null}
                  storage={options.services.storage}
                  locate={options.locate ?? locationDenied}
                >
                  <ChatRealtimeProvider>
                    <PushNotificationsProvider>
                      {ui}
                      <AuthStatusProbe />
                    </PushNotificationsProvider>
                  </ChatRealtimeProvider>
                </BuyerLocationProvider>
              </AuthProvider>
            </OnboardingProvider>
          </ThemePreferenceProvider>
        </I18nProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}
