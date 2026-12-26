import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { AuthUser, MyProfile } from '@bholtav/api-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton, Appearance } from 'react-native';
import { myProfileQueryKey } from '@/lib/profile';
import { StorageKey } from '@/lib/secure-storage';
import {
  apiError,
  fakeApi,
  memoryStorage,
  testSession,
  type FakeRoute,
} from '@/test-utils/fake-api';
import { createTestQueryClient, createTestServices, renderApp } from '@/test-utils/render-app';
import { SettingsScreen } from './settings-screen';

const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: { lat: 12.93524, lng: 77.62448 },
  defaultLocality: 'Koramangala',
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const noContent: FakeRoute = () => new Response(null, { status: 204 });

async function renderSignedIn(routes: Record<string, FakeRoute>, user: Partial<AuthUser> = {}) {
  const api = fakeApi(routes);
  const { storage, values } = memoryStorage();
  const services = createTestServices({ fetch: api.fetch, storage });
  await services.manager.setSession(testSession(user));
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(myProfileQueryKey, profile);
  const onSaveChoice = jest.fn((_language: string) => Promise.resolve());
  const onEditProfile = jest.fn();
  const onChangePassword = jest.fn();
  await renderApp(
    <SettingsScreen onEditProfile={onEditProfile} onChangePassword={onChangePassword} />,
    { services, queryClient, onSaveChoice },
  );
  expect(screen.getByTestId('auth-status')).toHaveTextContent('signed-in');
  return { api, values, queryClient, onSaveChoice, onEditProfile, onChangePassword };
}

/** Presses the destructive button of the confirm dialog Alert.alert showed. */
async function confirmDeletion(alert: jest.SpiedFunction<typeof Alert.alert>) {
  const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
  const destructive = buttons.find((button) => button.style === 'destructive');
  expect(destructive).toBeDefined();
  await act(() => {
    destructive?.onPress?.();
  });
}

describe('SettingsScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens profile edit', async () => {
    const { onEditProfile } = await renderSignedIn({});
    await fireEvent.press(screen.getByRole('button', { name: 'Edit profile' }));
    expect(onEditProfile).toHaveBeenCalled();
  });

  it('offers Change password only for accounts with a password', async () => {
    const { onChangePassword } = await renderSignedIn(
      {},
      { email: 'asha@example.com', hasPassword: true },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Change password' }));
    expect(onChangePassword).toHaveBeenCalled();
    await screen.unmount();

    await renderSignedIn({});
    expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull();
  });

  it('switches the theme at once and remembers it on the device', async () => {
    const setColorScheme = jest.spyOn(Appearance, 'setColorScheme');
    const { values } = await renderSignedIn({});

    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));

    expect(setColorScheme).toHaveBeenLastCalledWith('dark');
    expect(values.get(StorageKey.Theme)).toBe('dark');

    await fireEvent.press(screen.getByRole('radio', { name: 'Device setting' }));
    expect(setColorScheme).toHaveBeenLastCalledWith('auto');
  });

  it('signs out: tells the API, forgets the refresh token, clears cached data', async () => {
    const { api, values, queryClient } = await renderSignedIn({
      'POST /v1/auth/logout': noContent,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByText('signed-out')).toBeTruthy();
    expect(api.calls('POST /v1/auth/logout')[0]?.authorization).toBe('Bearer access-1');
    expect(values.has(StorageKey.RefreshToken)).toBe(false);
    expect(queryClient.getQueryData(myProfileQueryKey)).toBeUndefined();
  });

  it('signs out of all devices', async () => {
    const { api, values } = await renderSignedIn({ 'POST /v1/auth/logout-all': noContent });
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('signed-out')).toBeTruthy();
    expect(api.calls('POST /v1/auth/logout-all')).toHaveLength(1);
    expect(values.has(StorageKey.RefreshToken)).toBe(false);
  });

  it('stays signed in and shows an error when signing out everywhere fails', async () => {
    await renderSignedIn({ 'POST /v1/auth/logout-all': () => apiError(500, 'internal') });
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.getByTestId('auth-status')).toHaveTextContent('signed-in');
  });

  it('deletes the account only after confirmation', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api, values } = await renderSignedIn({ 'DELETE /v1/auth/account': noContent });

    await fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));
    expect(alert).toHaveBeenCalledWith(
      'Delete your account?',
      'Your profile will be removed and you will be signed out on all devices. This cannot be undone.',
      expect.any(Array),
    );
    expect(api.calls('DELETE /v1/auth/account')).toHaveLength(0);

    await confirmDeletion(alert);
    expect(await screen.findByText('signed-out')).toBeTruthy();
    expect(api.calls('DELETE /v1/auth/account')).toHaveLength(1);
    expect(values.has(StorageKey.RefreshToken)).toBe(false);
    await waitFor(() => {
      expect(alert).toHaveBeenLastCalledWith('Your account has been deleted.');
    });
  });

  it('asks to sign in again when the API wants a recent sign-in (403)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { api, values } = await renderSignedIn({
      'DELETE /v1/auth/account': () => apiError(403, 'auth.reauthentication_required'),
      'POST /v1/auth/logout': noContent,
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Delete account' }));
    await confirmDeletion(alert);

    expect(await screen.findByText('signed-out')).toBeTruthy();
    await waitFor(() => {
      expect(alert).toHaveBeenLastCalledWith(
        'For your security, please sign in again, then delete your account.',
      );
    });
    expect(api.calls('POST /v1/auth/logout')).toHaveLength(1);
    expect(values.has(StorageKey.RefreshToken)).toBe(false);
  });

  it('switches the language at once and saves it on the device and in the profile', async () => {
    const { api, onSaveChoice } = await renderSignedIn({
      'PUT /v1/me/profile': (body) => Response.json({ ...profile, ...(body as object) }),
    });

    await fireEvent.press(screen.getByRole('radio', { name: 'हिन्दी' }));

    expect(screen.getByRole('button', { name: 'साइन आउट करें' })).toBeTruthy();
    expect(onSaveChoice).toHaveBeenCalledWith('hi');
    await waitFor(() => {
      expect(api.calls('PUT /v1/me/profile')).toHaveLength(1);
    });
    expect(api.calls('PUT /v1/me/profile')[0]?.body).toEqual({
      displayName: 'Asha',
      defaultLocation: { lat: 12.93524, lng: 77.62448 },
      defaultLocality: 'Koramangala',
      preferredLanguage: 'hi',
    });
  });
});
