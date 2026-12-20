import type { DeviceInfo } from '@bholtav/api-client';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/** Same rule as the API's deviceInfoSchema. */
const INSTALLATION_ID = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_NAME_LENGTH = 100;
const MAX_APP_VERSION_LENGTH = 32;

export interface DeviceInfoSource {
  storage: KeyValueStore;
  platform: 'ios' | 'android';
  /** Device model or name, if known (shown in "your devices" later). */
  name?: string | null;
  appVersion?: string | null;
  /** Creates a new random installation ID (expo-crypto randomUUID in production). */
  randomId: () => string;
}

function bounded(value: string | null | undefined, max: number): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === '') return undefined;
  return Array.from(trimmed).slice(0, max).join('');
}

/**
 * Returns a function that describes this app installation for sign-in requests. The installation
 * ID is created once, kept in secure storage, and reused (one refresh-token family per device).
 */
export function createDeviceInfoProvider(source: DeviceInfoSource): () => Promise<DeviceInfo> {
  let installationId: Promise<string> | null = null;

  const loadInstallationId = async (): Promise<string> => {
    const stored = await source.storage.get(StorageKey.InstallationId);
    if (stored !== null && INSTALLATION_ID.test(stored)) return stored;
    const created = source.randomId();
    await source.storage.set(StorageKey.InstallationId, created);
    return created;
  };

  return async () => {
    installationId ??= loadInstallationId().catch((error: unknown) => {
      installationId = null; // try again next time
      throw error;
    });
    const name = bounded(source.name, MAX_NAME_LENGTH);
    const appVersion = bounded(source.appVersion, MAX_APP_VERSION_LENGTH);
    return {
      installationId: await installationId,
      platform: source.platform,
      ...(name === undefined ? {} : { name }),
      ...(appVersion === undefined ? {} : { appVersion }),
    };
  };
}
