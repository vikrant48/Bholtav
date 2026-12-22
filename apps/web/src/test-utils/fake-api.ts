// Test helper: a fake Bholtav API behind a fetch function (no SDK modules are mocked).
import type { AuthSession, AuthUser, MyProfile } from '@bholtav/api-client';
import { vi } from 'vitest';

export const BASE_URL = 'http://localhost:3000';

export function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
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

export function makeSession(user: Partial<AuthUser> = {}, n = 1): AuthSession {
  return {
    user: makeUser(user),
    accessToken: `access-${String(n)}`,
    // Far in the future so no refresh-ahead happens in tests.
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    refreshTokenExpiresAt: '2099-01-31T00:00:00.000Z',
    isNewUser: false,
  };
}

export function makeProfile(overrides: Partial<MyProfile> = {}): MyProfile {
  return {
    displayName: 'Asha',
    avatar: null,
    defaultLocation: { lat: 12.97159, lng: 77.59456 },
    defaultLocality: 'Koramangala, Bengaluru',
    preferredLanguage: 'en',
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

export interface RecordedCall {
  method: string;
  path: string;
  /** The full URL, with its query string. */
  url: URL;
  body: unknown;
  headers: Headers;
  credentials: RequestCredentials | undefined;
}

type Handler = (request: Request) => Response | Promise<Response>;

export function apiError(status: number, message: string, extra: object = {}): Response {
  return Response.json(
    { statusCode: status, error: 'Error', message, ...extra },
    { status, headers: status === 429 ? { 'retry-after': '30' } : {} },
  );
}

/**
 * `routes` maps `METHOD /path` to a handler. Unknown routes answer 404. Every call is recorded with
 * its parsed JSON body.
 */
export function fakeApi(routes: Record<string, Handler>) {
  const calls: RecordedCall[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.clone().text();
    calls.push({
      method: request.method,
      path: url.pathname,
      url,
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
      headers: request.headers,
      credentials: init?.credentials,
    });
    const handler = routes[`${request.method} ${url.pathname}`];
    if (handler === undefined) return apiError(404, 'not_found');
    return handler(request);
  });
  const callsTo = (method: string, path: string) =>
    calls.filter((call) => call.method === method && call.path === path);
  return { fetch, calls, callsTo };
}
