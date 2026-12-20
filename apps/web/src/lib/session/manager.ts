import { AuthSessionManager } from '@bholtav/api-client';

/** Web Locks name shared by every tab of this site. */
export const REFRESH_LOCK_NAME = 'bholtav-auth-refresh';

type LockFn = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * Serialises token refreshes across tabs with the Web Locks API, when the browser has it. The
 * refresh-token cookie is shared by all tabs, and the API treats a reused refresh token as theft.
 */
export function webLocksCrossTabLock(locks: LockManager | undefined): LockFn | undefined {
  if (locks === undefined) return undefined;
  return <T>(work: () => Promise<T>) =>
    locks.request(REFRESH_LOCK_NAME, () => work()) as Promise<T>;
}

export interface WebSessionOptions {
  /** This site's origin (`/v1/*` is proxied to the API). Defaults to window.location.origin. */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  locks?: LockManager;
}

/**
 * The browser's session manager. The access token stays in memory; the refresh token is an
 * httpOnly cookie set by the API (`refreshTokens: 'cookie'`), never readable by scripts.
 */
export function createWebSessionManager(options: WebSessionOptions = {}): AuthSessionManager {
  const locks = options.locks ?? (typeof navigator === 'undefined' ? undefined : navigator.locks);
  const crossTabLock = webLocksCrossTabLock(locks);
  return new AuthSessionManager({
    baseUrl: options.baseUrl ?? window.location.origin,
    refreshTokens: 'cookie',
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(crossTabLock === undefined ? {} : { crossTabLock }),
  });
}
