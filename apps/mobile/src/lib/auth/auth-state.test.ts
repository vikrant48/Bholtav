import { describe, expect, it } from '@jest/globals';
import { testUser } from '@/test-utils/fake-api';
import { routeGuards, statusForUser } from './auth-state';

describe('statusForUser', () => {
  it('is signed-out without a user', () => {
    expect(statusForUser(null)).toBe('signed-out');
  });

  it('needs a profile until the profile is complete', () => {
    expect(statusForUser(testUser({ profileComplete: false }))).toBe('needs-profile');
    expect(statusForUser(testUser({ profileComplete: true }))).toBe('signed-in');
  });
});

describe('routeGuards', () => {
  it('shows onboarding first to new signed-out users, then only the sign-in screens', () => {
    expect(routeGuards('signed-out', false)).toEqual({
      onboarding: true,
      auth: true,
      profileSetup: false,
      app: false,
    });
    expect(routeGuards('signed-out', true)).toEqual({
      onboarding: false,
      auth: true,
      profileSetup: false,
      app: false,
    });
  });

  it('lets users without a profile reach only profile setup', () => {
    expect(routeGuards('needs-profile', false)).toEqual({
      onboarding: false,
      auth: false,
      profileSetup: true,
      app: false,
    });
  });

  it('lets signed-in users reach only the app', () => {
    expect(routeGuards('signed-in', true)).toEqual({
      onboarding: false,
      auth: false,
      profileSetup: false,
      app: true,
    });
  });

  it('opens nothing while loading or offline', () => {
    for (const status of ['loading', 'offline'] as const) {
      expect(routeGuards(status, true)).toEqual({
        onboarding: false,
        auth: false,
        profileSetup: false,
        app: false,
      });
    }
  });
});
