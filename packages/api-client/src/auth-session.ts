import { createApiClient } from './create-api-client.js';
import type { Client } from './generated/client/index.js';
import { authRefresh, authSignOut } from './generated/sdk.gen.js';
import type { AuthSession } from './generated/types.gen.js';

/** Where a mobile app keeps the refresh token (expo-secure-store). */
export interface RefreshTokenStore {
  load(): Promise<string | null>;
  save(token: string): Promise<void>;
  clear(): Promise<void>;
}

export interface AuthSessionOptions {
  /** API origin, as for createApiClient. */
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  /** Headers sent with every request (e.g. Accept-Language). */
  headers?: Record<string, string>;
  /**
   * Mobile: a store for the refresh token, which travels in request bodies.
   * Web: `'cookie'` – the API keeps the refresh token in an httpOnly cookie the page never sees.
   */
  refreshTokens: RefreshTokenStore | 'cookie';
  /**
   * Serialises refreshes across browser tabs (e.g. the Web Locks API). Two tabs refreshing with
   * the same cookie at once would look like token theft to the API and sign the user out.
   */
  crossTabLock?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Refresh this long before the access token expires (default 60 s). */
  refreshMarginSeconds?: number;
  /** Clock for tests. */
  now?: () => number;
}

/** Codes the API uses when an account may not sign in (Step 20). */
export const ACCOUNT_RESTRICTION_CODES = ['auth.account_suspended', 'auth.account_banned'] as const;
export type AccountRestrictionCode = (typeof ACCOUNT_RESTRICTION_CODES)[number];

/** Why the API refused the session: suspended (until a time, or until lifted) or banned. */
export interface AccountRestriction {
  code: AccountRestrictionCode;
  /** End of a suspension (ISO time); null when banned or suspended until lifted. */
  until: string | null;
}

/** Reads an `auth.account_suspended` / `auth.account_banned` error body; null for anything else. */
export function readAccountRestriction(body: unknown): AccountRestriction | null {
  if (typeof body !== 'object' || body === null || !('message' in body)) return null;
  const code = ACCOUNT_RESTRICTION_CODES.find((value) => value === body.message);
  if (code === undefined) return null;
  const until = 'until' in body && typeof body.until === 'string' ? body.until : null;
  return { code, until: code === 'auth.account_suspended' ? until : null };
}

/** Result of `restore()`. */
export type RestoreResult =
  | { status: 'signed-in'; session: AuthSession }
  /** `restriction` when the account is suspended or banned. */
  | { status: 'signed-out'; restriction?: AccountRestriction }
  /** The API could not be reached: keep the stored token and try again later. */
  | { status: 'offline' };

type Listener = (session: AuthSession | null) => void;
type RestrictionListener = (restriction: AccountRestriction) => void;

/** Thrown by refresh() when the API refused the refresh token (the session is over). */
export class SessionExpiredError extends Error {
  constructor() {
    super('The session has ended; sign in again.');
    this.name = 'SessionExpiredError';
  }
}

/** Thrown by refresh() when the account is suspended or banned (the session is over too). */
export class AccountRestrictedError extends SessionExpiredError {
  constructor(readonly restriction: AccountRestriction) {
    super();
    this.name = 'AccountRestrictedError';
  }
}

/**
 * Keeps the user signed in (brief §5: 15-minute access tokens + rotating refresh tokens).
 *
 * - `client` adds `Authorization: Bearer …` to every request, refreshes shortly before the access
 *   token expires, and on a 401 refreshes once and retries the request.
 * - Refreshes are single-flight: concurrent requests share one refresh. A refresh token works only
 *   once, and presenting a used one signs the session out everywhere, so two parallel refreshes
 *   must never happen.
 * - The access token lives in memory only.
 */
export class AuthSessionManager {
  /** Client for every API call: authenticated when signed in, anonymous otherwise. */
  readonly client: Client;

  private current: AuthSession | null = null;
  private refreshing: Promise<AuthSession> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly restrictionListeners = new Set<RestrictionListener>();
  private readonly rawClient: Client;
  private readonly baseFetch: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly marginMs: number;

  constructor(private readonly options: AuthSessionOptions) {
    this.baseFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? Date.now;
    this.marginMs = (options.refreshMarginSeconds ?? 60) * 1000;
    const cookieMode = options.refreshTokens === 'cookie';
    const fetchWithCredentials: typeof globalThis.fetch = cookieMode
      ? (input, init) => this.baseFetch(input, { ...init, credentials: 'include' })
      : this.baseFetch;
    this.rawClient = createApiClient({
      baseUrl: options.baseUrl,
      fetch: fetchWithCredentials,
      ...(options.headers ? { headers: options.headers } : {}),
    });
    this.client = createApiClient({
      baseUrl: options.baseUrl,
      fetch: (input, init) => this.authorizedFetch(new Request(input, init), fetchWithCredentials),
      ...(options.headers ? { headers: options.headers } : {}),
    });
  }

  get session(): AuthSession | null {
    return this.current;
  }

  /** Calls `listener` whenever the session starts, refreshes or ends. Returns an unsubscribe. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Calls `listener` when a refresh is refused because the account is suspended or banned (the
   * session has then already been cleared). Returns an unsubscribe.
   */
  onAccountRestricted(listener: RestrictionListener): () => void {
    this.restrictionListeners.add(listener);
    return () => this.restrictionListeners.delete(listener);
  }

  /** Call with the result of any sign-in (OTP, email, Google, Apple). */
  async setSession(session: AuthSession): Promise<void> {
    const store = this.options.refreshTokens;
    if (store !== 'cookie' && session.refreshToken !== undefined) {
      await store.save(session.refreshToken);
    }
    this.current = session;
    this.emit();
  }

  /** At app start: resumes the previous session if its refresh token still works. */
  async restore(): Promise<RestoreResult> {
    const store = this.options.refreshTokens;
    if (store !== 'cookie' && (await store.load()) === null) return { status: 'signed-out' };
    try {
      return { status: 'signed-in', session: await this.refresh() };
    } catch (error) {
      if (error instanceof AccountRestrictedError)
        return { status: 'signed-out', restriction: error.restriction };
      if (error instanceof SessionExpiredError) return { status: 'signed-out' };
      return { status: 'offline' };
    }
  }

  /** New tokens now. Concurrent callers share one request. */
  refresh(): Promise<AuthSession> {
    this.refreshing ??= this.runRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Signs out this device (best effort on the server), then forgets the session locally. */
  async signOut(): Promise<void> {
    if (this.current !== null) {
      try {
        await authSignOut({ client: this.client });
      } catch {
        // Offline: the refresh token is forgotten below and expires on the server.
      }
    }
    await this.clear();
  }

  /** Forgets the session locally (e.g. after account deletion or sign-out everywhere). */
  async clear(): Promise<void> {
    const store = this.options.refreshTokens;
    if (store !== 'cookie') await store.clear();
    const hadSession = this.current !== null;
    this.current = null;
    if (hadSession) this.emit();
  }

  private async runRefresh(): Promise<AuthSession> {
    const store = this.options.refreshTokens;
    const work = async (): Promise<AuthSession> => {
      const refreshToken = store === 'cookie' ? undefined : await store.load();
      if (store !== 'cookie' && refreshToken === null) {
        await this.clear();
        throw new SessionExpiredError();
      }
      const result = await authRefresh({
        client: this.rawClient,
        body: refreshToken === undefined || refreshToken === null ? {} : { refreshToken },
      });
      if (result.data !== undefined) {
        await this.setSession(result.data);
        return result.data;
      }
      const status = result.response?.status;
      const restriction = readAccountRestriction(result.error);
      if (restriction !== null) {
        await this.clear();
        for (const listener of this.restrictionListeners) listener(restriction);
        throw new AccountRestrictedError(restriction);
      }
      if (status === 401) {
        await this.clear();
        throw new SessionExpiredError();
      }
      throw new Error(
        status === undefined
          ? 'Refresh failed: API unreachable'
          : `Refresh failed with HTTP ${String(status)}`,
      );
    };
    return this.options.crossTabLock ? this.options.crossTabLock(work) : work();
  }

  private expiresSoon(session: AuthSession): boolean {
    return Date.parse(session.accessTokenExpiresAt) - this.now() <= this.marginMs;
  }

  private async authorizedFetch(
    request: Request,
    send: typeof globalThis.fetch,
  ): Promise<Response> {
    if (this.current !== null && this.expiresSoon(this.current)) {
      try {
        await this.refresh();
      } catch {
        // Sent without a fresh token; a 401 below ends the session.
      }
    }
    const token = this.current?.accessToken;
    if (token === undefined) return send(request);

    const retryCopy = request.clone();
    const response = await send(withBearer(request, token));
    if (response.status !== 401) return response;

    // The access token was rejected (expired early, or the session was signed out elsewhere).
    try {
      const session = await this.refresh();
      return await send(withBearer(retryCopy, session.accessToken));
    } catch {
      return response;
    }
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.current);
  }
}

function withBearer(request: Request, token: string): Request {
  const headers = new Headers(request.headers);
  headers.set('authorization', `Bearer ${token}`);
  return new Request(request, { headers });
}
