'use client';

import {
  authMe,
  profileGet,
  type AccountRestriction,
  type AuthSession,
  type AuthSessionManager,
  type Client,
  type MyProfile,
} from '@bholtav/api-client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AppMessageKey } from '../i18n/catalogs';
import { statusFromSession, type AuthStatus } from './auth-state';
import { createAuthBroadcast, type AuthBroadcast } from './broadcast';

type RestoreState = 'pending' | 'done' | 'offline';

interface LoadedProfile {
  userId: string;
  profile: MyProfile;
}

export interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  /** The signed-in user's profile (null while loading or when signed out). */
  profile: MyProfile | null;
  /** Client for every API call (adds and refreshes the access token). */
  client: Client;
  /** A message for the sign-in page, e.g. after the account was deleted. */
  notice: AppMessageKey | null;
  /**
   * Set when the API ended the session (or refused to resume it) because the account is suspended
   * or banned (Step 20); the sign-in page explains it. Cleared by the next sign-in.
   */
  restriction: AccountRestriction | null;
  /** Starts the session returned by any sign-in. */
  signIn: (session: AuthSession) => Promise<void>;
  /** Reloads the account (e.g. after profile setup marks it complete). False if it failed. */
  refreshUser: () => Promise<boolean>;
  setProfile: (profile: MyProfile) => void;
  /** Signs this browser out (on the server too, when reachable), optionally with a notice. */
  signOut: (notice?: AppMessageKey) => Promise<void>;
  /** Forgets the session locally (after sign-out everywhere or account deletion). */
  endSession: (notice?: AppMessageKey) => Promise<void>;
  /** Checks the session again after `offline`. */
  retry: () => void;
  /**
   * A valid access token for connections the API client does not make (the realtime chat
   * socket): refreshed first when it expires within a minute, or always with `forceRefresh`
   * (after the server refused it). Null when signed out or when the refresh failed.
   */
  getAccessToken: (forceRefresh?: boolean) => Promise<string | null>;
}

/** Refresh the access token this long before it expires (same margin as the session manager). */
const TOKEN_REFRESH_MARGIN_MS = 60_000;

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  manager: AuthSessionManager;
  /** Tells other tabs about sign-in / sign-out (default: BroadcastChannel when available). */
  broadcast?: AuthBroadcast;
  children: ReactNode;
}

export function AuthProvider({ manager, broadcast, children }: AuthProviderProps) {
  const subscribe = useCallback((listener: () => void) => manager.subscribe(listener), [manager]);
  const session = useSyncExternalStore(
    subscribe,
    () => manager.session,
    () => null,
  );
  const [restoreState, setRestoreState] = useState<RestoreState>('pending');
  const [attempt, setAttempt] = useState(0);
  const [loadedProfile, setLoadedProfile] = useState<LoadedProfile | null>(null);
  const [notice, setNotice] = useState<AppMessageKey | null>(null);
  const [restriction, setRestriction] = useState<AccountRestriction | null>(null);
  // Created in an effect: BroadcastChannel also exists in Node, and the server must not open one.
  const channelRef = useRef<AuthBroadcast | null>(null);

  // Resume the previous session from the refresh-token cookie.
  useEffect(() => {
    let active = true;
    void manager.restore().then((result) => {
      if (!active) return;
      setRestoreState(result.status === 'offline' ? 'offline' : 'done');
      if (result.status === 'signed-out' && result.restriction !== undefined) {
        setRestriction(result.restriction);
      }
    });
    return () => {
      active = false;
    };
  }, [manager, attempt]);

  // A refresh refused because the account was suspended or banned: the manager has already
  // cleared the session; remember why and sign the other tabs out too.
  useEffect(
    () =>
      manager.onAccountRestricted((next) => {
        setRestriction(next);
        setLoadedProfile(null);
        channelRef.current?.post('signed-out');
      }),
    [manager],
  );

  // Follow sign-in / sign-out in other tabs.
  useEffect(() => {
    const channel = broadcast ?? createAuthBroadcast();
    channelRef.current = channel;
    const unsubscribe = channel.listen((event) => {
      if (event === 'signed-out') {
        void manager.clear();
      } else if (manager.session === null) {
        void manager.restore();
      }
    });
    return () => {
      unsubscribe();
      channelRef.current = null;
      if (broadcast === undefined) channel.close();
    };
  }, [broadcast, manager]);

  const status: AuthStatus =
    session === null && restoreState === 'pending'
      ? 'loading'
      : session === null && restoreState === 'offline'
        ? 'offline'
        : statusFromSession(session);

  // Load the profile of a signed-in user (name for greetings, saved language, …).
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  useEffect(() => {
    if (userId === null) return;
    let active = true;
    void profileGet({ client: manager.client }).then(({ data }) => {
      if (active && data !== undefined) setLoadedProfile({ userId, profile: data });
    });
    return () => {
      active = false;
    };
  }, [manager, userId]);

  const signIn = useCallback(
    async (next: AuthSession) => {
      setNotice(null);
      setRestriction(null);
      await manager.setSession(next);
      setRestoreState('done');
      channelRef.current?.post('signed-in');
    },
    [manager],
  );

  const refreshUser = useCallback(async () => {
    const { data } = await authMe({ client: manager.client });
    const current = manager.session;
    if (data === undefined || current === null) return false;
    await manager.setSession({ ...current, user: data });
    return true;
  }, [manager]);

  const signOut = useCallback(
    async (message?: AppMessageKey) => {
      setNotice(message ?? null);
      await manager.signOut();
      setLoadedProfile(null);
      channelRef.current?.post('signed-out');
    },
    [manager],
  );

  const endSession = useCallback(
    async (message?: AppMessageKey) => {
      setNotice(message ?? null);
      await manager.clear();
      setLoadedProfile(null);
      channelRef.current?.post('signed-out');
    },
    [manager],
  );

  const setProfile = useCallback(
    (next: MyProfile) => {
      if (userId !== null) setLoadedProfile({ userId, profile: next });
    },
    [userId],
  );

  const profile =
    userId !== null && loadedProfile?.userId === userId ? loadedProfile.profile : null;

  const retry = useCallback(() => {
    setRestoreState('pending');
    setAttempt((value) => value + 1);
  }, []);

  const getAccessToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      const current = manager.session;
      if (current === null) return null;
      const expiresSoon =
        Date.parse(current.accessTokenExpiresAt) - Date.now() <= TOKEN_REFRESH_MARGIN_MS;
      if (!forceRefresh && !expiresSoon) return current.accessToken;
      try {
        return (await manager.refresh()).accessToken;
      } catch {
        return null;
      }
    },
    [manager],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      profile,
      client: manager.client,
      notice,
      restriction,
      signIn,
      refreshUser,
      setProfile,
      signOut,
      endSession,
      retry,
      getAccessToken,
    }),
    [
      status,
      session,
      profile,
      manager,
      notice,
      restriction,
      signIn,
      refreshUser,
      setProfile,
      signOut,
      endSession,
      retry,
      getAccessToken,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
