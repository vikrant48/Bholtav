import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { createRefreshTokenStore } from './refresh-token-store';
import { secureStorage, StorageKey } from './secure-storage';

const mockKeychain = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
  getItemAsync: jest.fn((key: string) => Promise.resolve(mockKeychain.get(key) ?? null)),
  setItemAsync: jest.fn((key: string, value: string) => {
    mockKeychain.set(key, value);
    return Promise.resolve();
  }),
  deleteItemAsync: jest.fn((key: string) => {
    mockKeychain.delete(key);
    return Promise.resolve();
  }),
}));

// The mock's value for SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY.
const options = { keychainAccessible: 7 };

describe('secureStorage (expo-secure-store)', () => {
  beforeEach(() => {
    mockKeychain.clear();
    jest.clearAllMocks();
  });

  it('keeps values readable only while unlocked, on this device only', async () => {
    await secureStorage.set('bholtav.test', 'value');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('bholtav.test', 'value', options);
    expect(await secureStorage.get('bholtav.test')).toBe('value');
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith('bholtav.test', options);
    await secureStorage.remove('bholtav.test');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('bholtav.test', options);
    expect(await secureStorage.get('bholtav.test')).toBeNull();
  });

  it('stores the refresh token under its own key', async () => {
    const store = createRefreshTokenStore(secureStorage);
    expect(await store.load()).toBeNull();

    await store.save('refresh-token-0123456789');
    expect(mockKeychain.get(StorageKey.RefreshToken)).toBe('refresh-token-0123456789');
    expect(await store.load()).toBe('refresh-token-0123456789');

    await store.clear();
    expect(mockKeychain.has(StorageKey.RefreshToken)).toBe(false);
  });

  it('uses keys expo-secure-store accepts', () => {
    for (const key of Object.values(StorageKey)) expect(key).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});
