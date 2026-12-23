import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { getLocales } from 'expo-localization';
import { Platform } from 'react-native';
import { sessionManager } from '@/lib/api-client';
import { createSocketIoChatSocket } from '@/lib/chat/socket-io-chat-socket';
import { createDeviceInfoProvider } from '@/lib/device';
import { env } from '@/lib/env';
import { expoPushPlatform } from '@/lib/notifications/expo-push-platform';
import { APP_SCHEME, openPayPage } from '@/lib/orders/pay';
import { secureStorage } from '@/lib/secure-storage';
import type { AppServices } from '@/lib/services';

/** Production services. Imported only by the root layout (it reads the environment). */
export const appServices: AppServices = {
  manager: sessionManager,
  storage: secureStorage,
  getDevice: createDeviceInfoProvider({
    storage: secureStorage,
    // This app ships to Android and iOS only; the website has its own app (apps/web).
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    name: Constants.deviceName ?? null,
    appVersion: Constants.expoConfig?.version ?? null,
    randomId: () => Crypto.randomUUID(),
  }),
  deviceLanguageTags: () => getLocales().map((locale) => locale.languageTag),
  chatSocket: createSocketIoChatSocket(env.EXPO_PUBLIC_REALTIME_URL),
  push: expoPushPlatform,
  checkout: { siteUrl: env.EXPO_PUBLIC_SITE_URL, scheme: APP_SCHEME, openPayPage },
};
