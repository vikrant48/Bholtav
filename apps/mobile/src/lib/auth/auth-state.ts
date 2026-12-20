import type { AuthUser } from '@bholtav/api-client';

/**
 * Where the user is in the sign-in journey:
 * - `loading`: restoring the previous session at start-up.
 * - `offline`: a stored session exists but the API could not be reached (offer a retry; never
 *   sign the user out for that).
 * - `signed-out`, `needs-profile` (signed in, profile not set up yet), `signed-in`.
 */
export type AuthStatus = 'loading' | 'offline' | 'signed-out' | 'needs-profile' | 'signed-in';

export function statusForUser(user: AuthUser | null): 'signed-out' | 'needs-profile' | 'signed-in' {
  if (user === null) return 'signed-out';
  return user.profileComplete ? 'signed-in' : 'needs-profile';
}

/** Which route groups the root navigator may show (expo-router Stack.Protected guards). */
export interface RouteGuards {
  onboarding: boolean;
  auth: boolean;
  profileSetup: boolean;
  app: boolean;
}

/**
 * Signed-out users reach only onboarding (until done) and the sign-in screens; users without a
 * profile reach only profile setup; signed-in users reach the tabs and profile edit.
 */
export function routeGuards(status: AuthStatus, onboardingDone: boolean): RouteGuards {
  const signedOut = status === 'signed-out';
  return {
    onboarding: signedOut && !onboardingDone,
    auth: signedOut,
    profileSetup: status === 'needs-profile',
    app: status === 'signed-in',
  };
}
