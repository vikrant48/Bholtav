import {
  type AccountRestriction,
  type AuthSession,
  type AuthUser,
  authDeleteAccount,
  authSignOutEverywhere,
} from '@bholtav/api-client';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useServices } from '@/lib/services';
import { type AuthStatus, statusForUser } from './auth-state';

/** Result of an account action that talks to the API. */
export type AccountActionResult = { ok: true } | { ok: false; error: unknown };

/** Result of deleting the account. */
export type DeleteAccountResult =
  | { status: 'deleted' }
  /** The sign-in is too old: the user was signed out and must sign in again first. */
  | { status: 'reauthentication-required' }
  | { status: 'failed'; error: unknown };

export interface Auth {
  status: AuthStatus;
  user: AuthUser | null;
  /**
   * Set when the API ended the session (or refused to resume it) because the account is suspended
   * or banned (Step 20); the sign-in screen explains it. Cleared by the next sign-in.
   */
  restriction: AccountRestriction | null;
  /** Call with the session returned by any sign-in request. */
  completeSignIn: (session: AuthSession) => Promise<void>;
  /** After `offline`: tries to resume the stored session again. */
  retry: () => void;
  /** Profile setup succeeded: the user may now use the app. */
  markProfileComplete: () => void;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<AccountActionResult>;
  deleteAccount: () => Promise<DeleteAccountResult>;
}

const AuthContext = createContext<Auth | null>(null);

type Phase = 'loading' | 'offline' | 'ready';

const REAUTH_CODE = 'auth.reauthentication_required';

function isReauthError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    error.message === REAUTH_CODE
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>(() => (manager.session === null ? 'loading' : 'ready'));
  const [user, setUser] = useState<AuthUser | null>(() => manager.session?.user ?? null);
  const [restriction, setRestriction] = useState<AccountRestriction | null>(null);

  // Follow the session: sign-ins, refreshes, and the end of a session (refresh token rejected or
  // reused elsewhere, sign-out) all arrive here.
  useEffect(
    () =>
      manager.subscribe((session) => {
        setUser(session?.user ?? null);
        if (session === null) queryClient.clear();
      }),
    [manager, queryClient],
  );

  // A refresh refused because the account was suspended or banned: the session is already
  // cleared (the subscription above signs the app out); remember why for the sign-in screen.
  useEffect(
    () =>
      manager.onAccountRestricted((next) => {
        setRestriction(next);
      }),
    [manager],
  );

  // Resume the previous session at start-up (and on retry after `offline`).
  useEffect(() => {
    if (phase !== 'loading') return;
    let active = true;
    void manager.restore().then((result) => {
      if (!active) return;
      if (result.status === 'offline') {
        setPhase('offline');
        return;
      }
      if (result.status === 'signed-out' && result.restriction !== undefined) {
        setRestriction(result.restriction);
      }
      // A sign-in that finished meanwhile wins over a "signed-out" restore.
      setUser(
        result.status === 'signed-in' ? result.session.user : (manager.session?.user ?? null),
      );
      setPhase('ready');
    });
    return () => {
      active = false;
    };
  }, [manager, phase]);

  const retry = useCallback(() => {
    setPhase('loading');
  }, []);

  const completeSignIn = useCallback(
    async (session: AuthSession) => {
      setRestriction(null);
      await manager.setSession(session);
      setPhase('ready');
    },
    [manager],
  );

  const markProfileComplete = useCallback(() => {
    setUser((current) => (current === null ? null : { ...current, profileComplete: true }));
  }, []);

  const signOut = useCallback(() => manager.signOut(), [manager]);

  const signOutEverywhere = useCallback(async (): Promise<AccountActionResult> => {
    const { error, response } = await authSignOutEverywhere({ client: manager.client });
    if (response?.ok === true) {
      await manager.clear();
      return { ok: true };
    }
    return { ok: false, error };
  }, [manager]);

  const deleteAccount = useCallback(async (): Promise<DeleteAccountResult> => {
    const { error, response } = await authDeleteAccount({ client: manager.client });
    if (response?.ok === true) {
      await manager.clear();
      return { status: 'deleted' };
    }
    if (response?.status === 403 && isReauthError(error)) {
      await manager.signOut();
      return { status: 'reauthentication-required' };
    }
    return { status: 'failed', error };
  }, [manager]);

  const status: AuthStatus =
    phase === 'loading' ? 'loading' : phase === 'offline' ? 'offline' : statusForUser(user);

  const value = useMemo<Auth>(
    () => ({
      status,
      user,
      restriction,
      completeSignIn,
      retry,
      markProfileComplete,
      signOut,
      signOutEverywhere,
      deleteAccount,
    }),
    [
      status,
      user,
      restriction,
      completeSignIn,
      retry,
      markProfileComplete,
      signOut,
      signOutEverywhere,
      deleteAccount,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (auth === null) throw new Error('useAuth must be used inside <AuthProvider>');
  return auth;
}
