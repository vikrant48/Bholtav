import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { googleConfigForPlatform } from '@/lib/google-config';
import { fakeApi } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { LoginScreen } from './login-screen';

const mockIsAppleAvailable = jest.fn<() => Promise<boolean>>();

jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: () => mockIsAppleAvailable(),
  signInAsync: jest.fn(),
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
}));

jest.mock('expo-auth-session/providers/google', () => ({
  useIdTokenAuthRequest: () => [{}, null, jest.fn()],
}));

jest.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: jest.fn() }));

jest.mock('expo-crypto', () => ({
  getRandomBytes: jest.fn(),
  digestStringAsync: jest.fn(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { HEX: 'hex' },
}));

async function renderLogin(google: Parameters<typeof LoginScreen>[0]['google']) {
  const api = fakeApi({});
  const onPhone = jest.fn();
  const onEmail = jest.fn();
  await renderApp(<LoginScreen google={google} onPhone={onPhone} onEmail={onEmail} />, {
    services: createTestServices({ fetch: api.fetch }),
  });
  return { onPhone, onEmail };
}

describe('LoginScreen', () => {
  beforeEach(() => {
    mockIsAppleAvailable.mockReset();
    mockIsAppleAvailable.mockResolvedValue(false);
  });

  it('always offers phone and email', async () => {
    const { onPhone } = await renderLogin(null);
    expect(screen.getByRole('button', { name: 'Continue with phone' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue with email' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with phone' }));
    expect(onPhone).toHaveBeenCalled();
  });

  it('hides phone sign-in when SMS is not set up', async () => {
    const api = fakeApi({});
    await renderApp(<LoginScreen google={null} onPhone={undefined} onEmail={jest.fn()} />, {
      services: createTestServices({ fetch: api.fetch }),
    });
    expect(screen.queryByRole('button', { name: 'Continue with phone' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with email' })).toBeTruthy();
    expect(screen.getByText('Use your email, or continue with another account.')).toBeTruthy();
    expect(screen.queryByText(/mobile number/)).toBeNull();
  });

  it('hides Google and Apple when they are not configured or available', async () => {
    await renderLogin(null);
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with Apple' })).toBeNull();
  });

  it('shows Google when this platform has a client ID', async () => {
    await renderLogin({ androidClientId: 'android-client.apps.googleusercontent.com' });
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
  });

  it('shows Apple on iOS devices that support it', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'ios');
    mockIsAppleAvailable.mockResolvedValue(true);
    try {
      await renderLogin(null);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Continue with Apple' })).toBeTruthy();
      });
    } finally {
      os.restore();
    }
  });
});

describe('googleConfigForPlatform', () => {
  const ids = { android: 'a.apps', ios: 'i.apps', web: 'w.apps' };

  it('uses the client ID of the platform (plus the web ID when set)', () => {
    expect(googleConfigForPlatform(ids, 'android')).toEqual({
      androidClientId: 'a.apps',
      webClientId: 'w.apps',
    });
    expect(googleConfigForPlatform({ ios: 'i.apps' }, 'ios')).toEqual({ iosClientId: 'i.apps' });
  });

  it('is null when the platform has no client ID', () => {
    expect(googleConfigForPlatform({ web: 'w.apps' }, 'android')).toBeNull();
    expect(googleConfigForPlatform({ android: 'a.apps' }, 'ios')).toBeNull();
    expect(googleConfigForPlatform(ids, 'web')).toBeNull();
  });
});
