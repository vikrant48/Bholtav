import { describe, expect, it, vi } from 'vitest';
import { AuthSessionManager, type RefreshTokenStore } from './auth-session.js';
import { authMe } from './generated/sdk.gen.js';
import type { AuthSession } from './generated/types.gen.js';

const NOW = Date.parse('2026-12-20T10:00:00.000Z');

function session(n: number, expiresInMs = 15 * 60_000): AuthSession {
  return {
    user: {
      id: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e5f',
      role: 'user',
      phone: '+919876543210',
      email: null,
      emailVerified: false,
      hasPassword: false,
      profileComplete: true,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
    accessToken: `access-${String(n)}`,
    accessTokenExpiresAt: new Date(NOW + expiresInMs).toISOString(),
    refreshToken: `refresh-${String(n)}`,
    refreshTokenExpiresAt: '2027-01-19T10:00:00.000Z',
    isNewUser: false,
  };
}

function memoryStore(initial: string | null = null): RefreshTokenStore & { value: string | null } {
  return {
    value: initial,
    load() {
      return Promise.resolve(this.value);
    },
    save(token) {
      this.value = token;
      return Promise.resolve();
    },
    clear() {
      this.value = null;
      return Promise.resolve();
    },
  };
}

/** A fake API: /v1/auth/refresh rotates tokens; /v1/auth/me needs a current access token. */
function fakeApi(options: { refreshStatus?: number; validTokens?: Set<string> } = {}) {
  let issued = 1;
  const valid = options.validTokens ?? new Set<string>();
  const refreshBodies: unknown[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === '/v1/auth/refresh') {
      refreshBodies.push(await request.json());
      if (options.refreshStatus !== undefined && options.refreshStatus !== 200) {
        return Response.json(
          { statusCode: options.refreshStatus, message: 'auth.refresh_invalid' },
          {
            status: options.refreshStatus,
          },
        );
      }
      issued += 1;
      const next = session(issued);
      valid.add(next.accessToken);
      return Response.json(next);
    }
    if (url.pathname === '/v1/auth/me') {
      const token = request.headers.get('authorization')?.replace('Bearer ', '');
      if (token === undefined || !valid.has(token)) {
        return Response.json({ statusCode: 401, message: 'auth.unauthenticated' }, { status: 401 });
      }
      return Response.json(session(0).user);
    }
    return new Response(null, { status: 204 });
  });
  return { fetch, refreshBodies, valid };
}

describe('AuthSessionManager', () => {
  it('stores the refresh token and sends the access token', async () => {
    const api = fakeApi({ validTokens: new Set(['access-1']) });
    const store = memoryStore();
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: store,
      now: () => NOW,
    });

    await manager.setSession(session(1));
    expect(store.value).toBe('refresh-1');
    const { data } = await authMe({ client: manager.client });
    expect(data?.id).toBe(session(0).user.id);
    expect(api.refreshBodies).toHaveLength(0);
  });

  it('refreshes once on a 401 and retries the request with the new token', async () => {
    const api = fakeApi();
    const store = memoryStore();
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: store,
      now: () => NOW,
    });
    await manager.setSession(session(1)); // access-1 is not accepted by the fake API

    const { data, response } = await authMe({ client: manager.client });
    expect(response?.status).toBe(200);
    expect(data?.id).toBeDefined();
    expect(api.refreshBodies).toEqual([{ refreshToken: 'refresh-1' }]);
    expect(store.value).toBe('refresh-2');
    expect(manager.session?.accessToken).toBe('access-2');
  });

  it('shares one refresh between concurrent requests', async () => {
    const api = fakeApi();
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: memoryStore(),
      now: () => NOW,
    });
    await manager.setSession(session(1));

    await Promise.all([1, 2, 3, 4].map(() => authMe({ client: manager.client })));
    expect(api.refreshBodies).toHaveLength(1);
  });

  it('refreshes ahead of expiry', async () => {
    const api = fakeApi({ validTokens: new Set(['access-1']) });
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: memoryStore(),
      now: () => NOW,
    });
    await manager.setSession(session(1, 30_000)); // expires in 30 s, margin is 60 s

    await authMe({ client: manager.client });
    expect(api.refreshBodies).toHaveLength(1);
    expect(manager.session?.accessToken).toBe('access-2');
  });

  it('ends the session when the refresh token is refused', async () => {
    const api = fakeApi({ refreshStatus: 401 });
    const store = memoryStore();
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: store,
      now: () => NOW,
    });
    const listener = vi.fn();
    manager.subscribe(listener);
    await manager.setSession(session(1));

    const { response } = await authMe({ client: manager.client });
    expect(response?.status).toBe(401);
    expect(manager.session).toBeNull();
    expect(store.value).toBeNull();
    expect(listener).toHaveBeenLastCalledWith(null);
  });

  it('restores a stored session, or reports signed-out / offline', async () => {
    const api = fakeApi();
    const restored = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: memoryStore('refresh-1'),
    });
    expect((await restored.restore()).status).toBe('signed-in');

    const empty = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: memoryStore(),
    });
    expect(await empty.restore()).toEqual({ status: 'signed-out' });

    const store = memoryStore('refresh-1');
    const offline = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: () => Promise.reject(new TypeError('Network request failed')),
      refreshTokens: store,
    });
    expect(await offline.restore()).toEqual({ status: 'offline' });
    expect(store.value).toBe('refresh-1');
  });

  it('uses the cookie on the web: empty refresh body, credentials included, cross-tab lock', async () => {
    const api = fakeApi();
    let locked = 0;
    const lock = <T>(work: () => Promise<T>): Promise<T> => {
      locked += 1;
      return work();
    };
    const manager = new AuthSessionManager({
      baseUrl: 'http://web.test',
      fetch: api.fetch,
      refreshTokens: 'cookie',
      crossTabLock: lock,
    });

    expect((await manager.restore()).status).toBe('signed-in');
    expect(api.refreshBodies).toEqual([{}]);
    expect(locked).toBe(1);
    const init = api.fetch.mock.calls[0]?.[1];
    expect(init?.credentials).toBe('include');
  });

  it('signs out on the server and forgets the session', async () => {
    const api = fakeApi({ validTokens: new Set(['access-1']) });
    const store = memoryStore();
    const manager = new AuthSessionManager({
      baseUrl: 'http://api.test',
      fetch: api.fetch,
      refreshTokens: store,
      now: () => NOW,
    });
    await manager.setSession(session(1));
    await manager.signOut();
    const urls = api.fetch.mock.calls.map(([input, init]) => new Request(input, init).url);
    expect(urls).toContain('http://api.test/v1/auth/logout');
    expect(manager.session).toBeNull();
    expect(store.value).toBeNull();
  });
});
