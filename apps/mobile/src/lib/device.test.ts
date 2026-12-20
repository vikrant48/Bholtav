import { describe, expect, it, jest } from '@jest/globals';
import { memoryStorage } from '@/test-utils/fake-api';
import { createDeviceInfoProvider } from './device';
import { StorageKey } from './secure-storage';

describe('createDeviceInfoProvider', () => {
  it('creates the installation ID once and keeps it', async () => {
    const { storage, values } = memoryStorage();
    const randomId = jest
      .fn<() => string>()
      .mockReturnValueOnce('0b0c3a52-6a3c-4b8e-9d55-1f9e3c2a7b10')
      .mockReturnValueOnce('another-id-should-not-be-used');
    const getDevice = createDeviceInfoProvider({
      storage,
      platform: 'android',
      name: 'Pixel 9',
      appVersion: '0.1.0',
      randomId,
    });

    const first = await getDevice();
    const second = await getDevice();

    expect(first).toEqual({
      installationId: '0b0c3a52-6a3c-4b8e-9d55-1f9e3c2a7b10',
      platform: 'android',
      name: 'Pixel 9',
      appVersion: '0.1.0',
    });
    expect(second.installationId).toBe(first.installationId);
    expect(values.get(StorageKey.InstallationId)).toBe(first.installationId);
    expect(randomId).toHaveBeenCalledTimes(1);
  });

  it('reuses a stored ID and omits unknown name and version', async () => {
    const { storage } = memoryStorage({ [StorageKey.InstallationId]: 'stored-installation-id' });
    const getDevice = createDeviceInfoProvider({
      storage,
      platform: 'ios',
      name: null,
      appVersion: '  ',
      randomId: () => 'unused-random-id',
    });
    expect(await getDevice()).toEqual({
      installationId: 'stored-installation-id',
      platform: 'ios',
    });
  });

  it('replaces a stored ID the API would reject', async () => {
    const { storage } = memoryStorage({ [StorageKey.InstallationId]: 'bad id!' });
    const getDevice = createDeviceInfoProvider({
      storage,
      platform: 'ios',
      randomId: () => 'fresh-installation-id',
    });
    expect((await getDevice()).installationId).toBe('fresh-installation-id');
  });
});
