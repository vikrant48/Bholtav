import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { fakeApi, memoryStorage, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { AccountScreen } from './account-screen';

describe('AccountScreen', () => {
  it('shows who is signed in and opens Settings and the activity screens', async () => {
    const api = fakeApi({});
    const { storage } = memoryStorage();
    const services = createTestServices({ fetch: api.fetch, storage });
    await services.manager.setSession(testSession());
    const onSettings = jest.fn();
    const onMyListings = jest.fn();
    await renderApp(<AccountScreen onSettings={onSettings} onMyListings={onMyListings} />, {
      services,
    });

    expect(screen.getByText('Signed in as +91 98765 43210')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Settings' }));
    expect(onSettings).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'My listings' }));
    expect(onMyListings).toHaveBeenCalled();
    // Sign-out and account deletion moved to Settings.
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });
});
