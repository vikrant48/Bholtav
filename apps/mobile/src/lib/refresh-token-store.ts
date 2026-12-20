import type { RefreshTokenStore } from '@bholtav/api-client';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/** Keeps the rotating refresh token in secure storage (the access token stays in memory). */
export function createRefreshTokenStore(storage: KeyValueStore): RefreshTokenStore {
  return {
    load: () => storage.get(StorageKey.RefreshToken),
    save: (token) => storage.set(StorageKey.RefreshToken, token),
    clear: () => storage.remove(StorageKey.RefreshToken),
  };
}
