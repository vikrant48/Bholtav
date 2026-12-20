import { authMe } from '@bholtav/api-client';
import { describe, expect, it, vi } from 'vitest';
import { BASE_URL, fakeApi, makeSession } from '@/test-utils/fake-api';
import { createWebSessionManager, REFRESH_LOCK_NAME, webLocksCrossTabLock } from './manager';

describe('web session manager (token storage)', () => {
  it('refreshes from the httpOnly cookie: empty body, credentials included, no token in JS', async () => {
    const session = makeSession();
    const api = fakeApi({
      'POST /v1/auth/refresh': () => Response.json(session),
      'GET /v1/auth/me': (request) =>
        request.headers.get('authorization') === 'Bearer access-1'
          ? Response.json(session.user)
          : Response.json(
              { statusCode: 401, error: 'Unauthorized', message: 'x' },
              { status: 401 },
            ),
    });
    const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch: api.fetch });

    const restored = await manager.restore();
    expect(restored.status).toBe('signed-in');
    const [refresh] = api.callsTo('POST', '/v1/auth/refresh');
    expect(refresh?.body).toEqual({});
    expect(refresh?.credentials).toBe('include');
    // The web never receives a refresh token in the body.
    expect(manager.session?.refreshToken).toBeUndefined();

    const { data } = await authMe({ client: manager.client });
    expect(data?.id).toBe(session.user.id);
    expect(api.callsTo('GET', '/v1/auth/me')[0]?.credentials).toBe('include');
  });

  it('reports signed-out when the cookie is missing or refused', async () => {
    const api = fakeApi({
      'POST /v1/auth/refresh': () =>
        Response.json(
          { statusCode: 401, error: 'Unauthorized', message: 'auth.refresh_invalid' },
          { status: 401 },
        ),
    });
    const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch: api.fetch });
    expect(await manager.restore()).toEqual({ status: 'signed-out' });
  });

  it('serialises refreshes across tabs with the Web Locks API', async () => {
    const request = vi.fn((_name: string, callback: (lock: Lock | null) => unknown) =>
      Promise.resolve(callback(null)),
    );
    const locks = { request, query: vi.fn() } as unknown as LockManager;
    const api = fakeApi({ 'POST /v1/auth/refresh': () => Response.json(makeSession()) });
    const manager = createWebSessionManager({ baseUrl: BASE_URL, fetch: api.fetch, locks });

    await manager.restore();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(REFRESH_LOCK_NAME);
  });

  it('works without the Web Locks API', () => {
    expect(webLocksCrossTabLock(undefined)).toBeUndefined();
  });
});
