import type { AuthSessionManager, DeviceInfo } from '@bholtav/api-client';
import { createContext, type ReactNode, useContext } from 'react';
import type { ChatSocketFactory } from '@/lib/chat/chat-socket';
import type { PushPlatform } from '@/lib/notifications/push-platform';
import type { CheckoutLauncher } from '@/lib/orders/pay';
import type { KeyValueStore } from '@/lib/secure-storage';

/**
 * Everything screens need from the outside world. Production values live in
 * `lib/app-services.ts`; tests pass their own (fake fetch, in-memory storage).
 */
export interface AppServices {
  /** Session manager: `manager.client` is the client for every API call. */
  manager: AuthSessionManager;
  /** Device preferences (onboarding flag, language) and IDs. */
  storage: KeyValueStore;
  /** The `device` object for sign-in requests. */
  getDevice: () => Promise<DeviceInfo>;
  /** The device's preferred languages (BCP 47 tags, most preferred first). */
  deviceLanguageTags: () => readonly string[];
  /**
   * Opens realtime connections (chat). Production: socket.io-client to apps/realtime. Left out in
   * tests that do not need live updates (the app then works without them).
   */
  chatSocket?: ChatSocketFactory;
  /**
   * The phone's notification system (Step 16). Production: expo-notifications. Left out in tests
   * that do not need push (the app then works without it).
   */
  push?: PushPlatform;
  /**
   * Secure Pay checkout (Step 17): opens the website checkout page in an in-app browser.
   * Production: expo-web-browser. Left out in tests that do not pay (the Pay button then shows an
   * error).
   */
  checkout?: CheckoutLauncher;
}

const ServicesContext = createContext<AppServices | null>(null);

export function ServicesProvider({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  return <ServicesContext value={services}>{children}</ServicesContext>;
}

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (services === null) throw new Error('useServices must be used inside <ServicesProvider>');
  return services;
}
