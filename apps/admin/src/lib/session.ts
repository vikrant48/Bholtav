import {
  adminAuthLogout,
  adminAuthRefresh,
  type Client,
  createApiClient,
} from '@bholtav/api-client';
import { AdminAuthErrorCode, type AdminSession } from '@bholtav/validation';

/** Web Locks name shared by every tab of the admin panel. */
export const ADMIN_REFRESH_LOCK = 'bholtav-admin-refresh';

/** `unknown` until the first restore() finished. */
export type AdminSessionStatus = 'unknown' | 'signed-in' | 'signed-out';

export interface AdminSessionOptions {
  /** API origin. Default: this site's own origin (`/v1/*` is proxied to the API). */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  /** Serialises refreshes across tabs (default: the Web Locks API when the browser has it). */
  locks?: LockManager;
  /** Refresh this long before the access token expires (default 60 s). */
  refreshMarginMs?: number;
  now?: () => number;
}

type Listener = () => void;

/**
 * This site's origin in the browser. The module is also evaluated during server rendering, where no
 * API call is ever made (queries run in the browser only), so a placeholder origin is enough there.
 */
function sameOrigin(): string {
  return typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
}

/** Reads the stable error code (`message`) from an API error body. */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.clone().json();
    if (typeof body === 'object' && body !== null && 'message' in body) {
      return typeof body.message === 'string' ? body.message : null;
    }
  } catch {
    // Not JSON.
  }
  return null;
}

/**
 * Keeps a staff member signed in to the admin panel.
 *
 * - The access token lives in memory only; the refresh token is the httpOnly
 *   `bholtav_admin_refresh` cookie (Path=/v1/admin/auth) that scripts never see.
 * - `client` adds `Authorization: Bearer …`, refreshes shortly before the access token expires and,
 *   on a 401, refreshes once and retries the request.
 * - Refreshes are single-flight in this tab and serialised across tabs (Web Locks): a refresh token
 *   works only once, and the API treats a reused one as theft and ends the session.
 * - The server ends the session after 8 h, or 30 min without a refresh; a refused refresh signs out.
 */
export class AdminSessionManager {
  /** Client for every admin API call (authenticated when signed in). */
  readonly client: Client;
  /** Client without the bearer token: sign-in steps and refresh. */
  readonly publicClient: Client;

  private current: AdminSession | null = null;
  private state: AdminSessionStatus = 'unknown';
  private refreshing: Promise<AdminSession | null> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly baseFetch: typeof globalThis.fetch;
  private readonly marginMs: number;
  private readonly now: () => number;

  constructor(private readonly options: AdminSessionOptions = {}) {
    const injected = options.fetch;
    this.baseFetch = (input, init) =>
      (injected ?? globalThis.fetch)(input, { ...init, credentials: 'same-origin' });
    this.marginMs = options.refreshMarginMs ?? 60_000;
    this.now = options.now ?? Date.now;
    const baseUrl = options.baseUrl ?? sameOrigin();
    this.publicClient = createApiClient({ baseUrl, fetch: this.baseFetch });
    this.client = createApiClient({
      baseUrl,
      fetch: (input, init) => this.authorizedFetch(new Request(input, init)),
    });
  }

  get session(): AdminSession | null {
    return this.current;
  }

  get status(): AdminSessionStatus {
    return this.state;
  }

  /** Called whenever the session starts, refreshes or ends. Returns an unsubscribe. */
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getStatus = (): AdminSessionStatus => this.state;

  /** Call with the session from the MFA step. */
  setSession(session: AdminSession): void {
    this.current = session;
    this.state = 'signed-in';
    this.emit();
  }

  /** Forgets the session in this tab (the server session may still exist). */
  clear(): void {
    if (this.current === null && this.state === 'signed-out') return;
    this.current = null;
    this.state = 'signed-out';
    this.emit();
  }

  /** On page load: gets an access token with the refresh cookie, if there is a session. */
  async restore(): Promise<AdminSessionStatus> {
    if (this.state === 'signed-in') return this.state;
    try {
      await this.refresh();
    } catch {
      // API unreachable: show the sign-in page; signing in tries again.
      this.clear();
    }
    return this.state;
  }

  /**
   * Rotates the refresh cookie and gets a new access token. Resolves null (and signs out) when the
   * API refused the cookie; throws when the API could not be reached.
   */
  refresh(): Promise<AdminSession | null> {
    if (this.refreshing !== null) return this.refreshing;
    const work = async (): Promise<AdminSession | null> => {
      const result = await adminAuthRefresh({ client: this.publicClient });
      if (result.response === undefined) throw new Error('admin.network_error');
      if (result.response.ok && result.data !== undefined) {
        this.setSession(result.data.session);
        return result.data.session;
      }
      if (result.response.status >= 500) throw new Error('admin.refresh_failed');
      this.clear();
      return null;
    };
    const locks =
      this.options.locks ?? (typeof navigator === 'undefined' ? undefined : navigator.locks);
    // The lock is held until the refresh promise settles (other tabs wait, then use the new cookie).
    const run: Promise<AdminSession | null> =
      locks === undefined
        ? work()
        : locks.request(ADMIN_REFRESH_LOCK, work).then((session) => session);
    this.refreshing = run.finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Ends the session on the server (revokes the refresh token) and here. */
  async signOut(): Promise<void> {
    try {
      await adminAuthLogout({ client: this.client });
    } finally {
      this.clear();
    }
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private needsRefresh(session: AdminSession): boolean {
    return Date.parse(session.accessTokenExpiresAt) - this.now() <= this.marginMs;
  }

  private send(request: Request, session: AdminSession | null): Promise<Response> {
    const headers = new Headers(request.headers);
    if (session !== null) headers.set('Authorization', `Bearer ${session.accessToken}`);
    return this.baseFetch(new Request(request, { headers }));
  }

  private async authorizedFetch(request: Request): Promise<Response> {
    let session = this.current;
    if (session !== null && this.needsRefresh(session)) {
      session = await this.refresh().catch(() => this.current);
    }
    const retry = request.clone();
    const response = await this.send(request, session);
    if (response.status === 401 && session !== null) {
      const renewed = await this.refresh().catch(() => null);
      if (renewed === null) return response;
      return this.send(retry, renewed);
    }
    if (
      response.status === 403 &&
      (await readErrorCode(response)) === AdminAuthErrorCode.SessionRequired
    ) {
      // Not an admin-panel session (or 2FA missing): sign in again.
      this.clear();
    }
    return response;
  }
}

/** The admin panel's single session (browser only; the server never calls the API). */
export const adminSession = new AdminSessionManager();
