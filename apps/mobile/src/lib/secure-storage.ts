import * as SecureStore from 'expo-secure-store';

/** A small async key-value store. Production uses the device keychain / keystore. */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Every key the app keeps on the device (expo-secure-store allows `[A-Za-z0-9._-]`). */
export const StorageKey = {
  RefreshToken: 'bholtav.refresh_token',
  InstallationId: 'bholtav.installation_id',
  OnboardingDone: 'bholtav.onboarding_done',
  Language: 'bholtav.language',
  /** Where the buyer browses from: a chosen city or the current location rounded to ~1 km. */
  BuyerLocation: 'bholtav.buyer_location',
  /** The notification permission explainer was shown once (Step 16). */
  PushPromptSeen: 'bholtav.push_prompt_seen',
  /** Light, dark or the device setting (Settings → Theme). */
  Theme: 'bholtav.theme',
} as const;

/**
 * Readable only while the device is unlocked, and never copied to another device through a
 * backup (a restored phone must sign in again).
 */
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** expo-secure-store (iOS Keychain / Android Keystore). Brief §5: mobile tokens live here. */
export const secureStorage: KeyValueStore = {
  get: (key) => SecureStore.getItemAsync(key, options),
  set: (key, value) => SecureStore.setItemAsync(key, value, options),
  remove: (key) => SecureStore.deleteItemAsync(key, options),
};
