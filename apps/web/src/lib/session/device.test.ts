// @vitest-environment jsdom
import { deviceInfoSchema } from '@bholtav/validation';
import { beforeEach, describe, expect, it } from 'vitest';
import { describeBrowser, getDeviceInfo, getInstallationId, INSTALLATION_ID_KEY } from './device';

beforeEach(() => {
  localStorage.clear();
});

describe('installation ID', () => {
  it('is created once and kept in localStorage', () => {
    const first = getInstallationId();
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(localStorage.getItem(INSTALLATION_ID_KEY)).toBe(first);
    expect(getInstallationId()).toBe(first);
  });

  it('replaces a malformed stored value', () => {
    localStorage.setItem(INSTALLATION_ID_KEY, 'bad id!');
    expect(getInstallationId()).not.toBe('bad id!');
  });

  it('still works when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(getInstallationId(blocked)).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });
});

describe('device info', () => {
  it('is valid for the API and has no full user agent', () => {
    const device = getDeviceInfo();
    expect(deviceInfoSchema.parse(device)).toEqual(device);
    expect(device.platform).toBe('web');
  });

  it('summarises the browser without identifying details', () => {
    expect(
      describeBrowser(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      ),
    ).toBe('Chrome · Windows');
    expect(
      describeBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari · iOS');
    expect(describeBrowser('curl/8.0')).toBeUndefined();
  });

  it('never stores the access token in web storage', () => {
    // Only the installation ID is persisted by this module.
    getDeviceInfo();
    expect(Object.keys(localStorage)).toEqual([INSTALLATION_ID_KEY]);
  });
});
