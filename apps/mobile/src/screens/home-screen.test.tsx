import { describe, expect, it } from '@jest/globals';
import type { MyProfile } from '@bholtav/api-client';
import { screen } from '@testing-library/react-native';
import { fakeApi, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { HomeScreen } from './home-screen';

const profile: MyProfile = {
  displayName: 'Asha',
  avatarKey: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

describe('HomeScreen', () => {
  it('greets the user by name with the access token', async () => {
    const api = fakeApi({ 'GET /v1/me/profile': () => Response.json(profile) });
    const services = createTestServices({ fetch: api.fetch });
    await services.manager.setSession(testSession());

    await renderApp(<HomeScreen />, { services });

    expect(await screen.findByText('Hello, Asha')).toBeTruthy();
    expect(screen.getByText('Items for sale near you will appear here.')).toBeTruthy();
    expect(api.calls('GET /v1/me/profile')[0]?.authorization).toBe('Bearer access-1');
  });

  it('greets in Hindi when Hindi is chosen', async () => {
    const api = fakeApi({ 'GET /v1/me/profile': () => Response.json(profile) });
    const services = createTestServices({ fetch: api.fetch });
    await services.manager.setSession(testSession());

    await renderApp(<HomeScreen />, { services, language: 'hi' });

    expect(await screen.findByText(/Asha/)).toBeTruthy();
    expect(screen.queryByText('Hello, Asha')).toBeNull();
  });
});
