import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { StorageKey } from '@/lib/secure-storage';
import {
  apiError,
  fakeApi,
  memoryStorage,
  testSession,
  type FakeRoute,
} from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { useAuth } from './auth-context';

const STORED = { [StorageKey.RefreshToken]: 'stored-refresh-token-0123456789' };

function RetryButton() {
  const { retry } = useAuth();
  return (
    <Pressable accessibilityRole="button" onPress={retry}>
      <Text>retry</Text>
    </Pressable>
  );
}

async function renderWith(routes: Record<string, FakeRoute>, stored: Record<string, string>) {
  const api = fakeApi(routes);
  const { storage, values } = memoryStorage(stored);
  const services = createTestServices({ fetch: api.fetch, storage });
  await renderApp(<RetryButton />, { services });
  return { api, values, services };
}

describe('AuthProvider', () => {
  it('is signed-out when no refresh token is stored (no request sent)', async () => {
    const { api } = await renderWith({}, {});
    expect(await screen.findByText('signed-out')).toBeTruthy();
    expect(api.requests).toHaveLength(0);
  });

  it('resumes a stored session as signed-in', async () => {
    const { api, values } = await renderWith(
      { 'POST /v1/auth/refresh': () => Response.json(testSession({}, 2)) },
      STORED,
    );
    expect(await screen.findByText('signed-in')).toBeTruthy();
    expect(api.calls('POST /v1/auth/refresh')[0]?.body).toEqual({
      refreshToken: 'stored-refresh-token-0123456789',
    });
    expect(values.get(StorageKey.RefreshToken)).toBe(testSession({}, 2).refreshToken);
  });

  it('sends users without a profile to profile setup', async () => {
    await renderWith(
      { 'POST /v1/auth/refresh': () => Response.json(testSession({ profileComplete: false })) },
      STORED,
    );
    expect(await screen.findByText('needs-profile')).toBeTruthy();
  });

  it('is signed-out when the stored refresh token is rejected, and forgets it', async () => {
    const { values } = await renderWith(
      { 'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid') },
      STORED,
    );
    expect(await screen.findByText('signed-out')).toBeTruthy();
    expect(values.has(StorageKey.RefreshToken)).toBe(false);
  });

  it('is offline (keeping the token) when the API cannot be reached, and retries', async () => {
    let online = false;
    const { values } = await renderWith(
      {
        'POST /v1/auth/refresh': () => {
          if (!online) throw new TypeError('Network request failed');
          return Response.json(testSession());
        },
      },
      STORED,
    );
    expect(await screen.findByText('offline')).toBeTruthy();
    expect(values.get(StorageKey.RefreshToken)).toBe(STORED[StorageKey.RefreshToken]);

    online = true;
    await fireEvent.press(screen.getByRole('button', { name: 'retry' }));
    expect(await screen.findByText('signed-in')).toBeTruthy();
  });

  it('goes to signed-out when the session manager ends the session', async () => {
    const { services } = await renderWith(
      { 'POST /v1/auth/refresh': () => Response.json(testSession()) },
      STORED,
    );
    expect(await screen.findByText('signed-in')).toBeTruthy();

    // e.g. a refresh was rejected because the token was reused elsewhere
    await act(() => services.manager.clear());
    expect(await screen.findByText('signed-out')).toBeTruthy();
  });
});
