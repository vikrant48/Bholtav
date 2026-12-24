// Test helpers only: a fake Bhavbol API behind a fetch function (never used by the app itself).
import { jest } from '@jest/globals';
import type { AuthSession, AuthUser } from '@bholtav/api-client';
import type { KeyValueStore } from '@/lib/secure-storage';

/** fetch has two overloads; a mock can only take one signature that covers both. */
export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
  authorization: string | null;
}

/** Answers one request. `body` is the parsed JSON body (undefined when empty). */
export type FakeRoute = (body: unknown, request: Request) => Response | Promise<Response>;

/**
 * A fetch that routes `"METHOD /path"` to handlers and records every request. Unknown routes
 * answer 404.
 */
export function fakeApi(routes: Readonly<Record<string, FakeRoute>>) {
  const requests: RecordedRequest[] = [];
  const fetch = jest.fn<FetchFn>(async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const text = await request.clone().text();
    const body: unknown = text === '' ? undefined : JSON.parse(text);
    requests.push({
      method: request.method,
      path,
      body,
      authorization: request.headers.get('authorization'),
    });
    const route = routes[`${request.method} ${path}`];
    if (route === undefined) {
      return Response.json(
        { statusCode: 404, error: 'Not Found', message: 'not_found' },
        { status: 404 },
      );
    }
    return route(body, request);
  });
  return {
    fetch,
    requests,
    /** Requests sent to `"METHOD /path"`. */
    calls: (key: string) => requests.filter((r) => `${r.method} ${r.path}` === key),
  };
}

/** A JSON error body as the API sends it. */
export function apiError(statusCode: number, message: string, extra: object = {}): Response {
  return Response.json({ statusCode, error: 'Error', message, ...extra }, { status: statusCode });
}

export const NOW = Date.parse('2026-12-20T10:00:00.000Z');

export function testUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e5f',
    role: 'user',
    phone: '+919876543210',
    email: null,
    emailVerified: false,
    hasPassword: false,
    profileComplete: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** A session that stays valid for the whole test (access token far in the future). */
export function testSession(user: Partial<AuthUser> = {}, n = 1): AuthSession {
  return {
    user: testUser(user),
    accessToken: `access-${String(n)}`,
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    refreshToken: `refresh-token-${String(n)}-0123456789`,
    refreshTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    isNewUser: false,
  };
}

/** In-memory KeyValueStore. */
export function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage: KeyValueStore = {
    get: (key) => Promise.resolve(values.get(key) ?? null),
    set: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      values.delete(key);
      return Promise.resolve();
    },
  };
  return { storage, values };
}
