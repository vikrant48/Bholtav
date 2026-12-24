import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminAuthErrorCode, AuthErrorCode } from '@bholtav/validation';
import type { AuthContext } from '../auth.types.js';
import { AdminSessionGuard, adminSessionError, routePath } from './admin-session.guard.js';

const app: AuthContext = {
  userId: '00000000-0000-7000-8000-000000000001',
  role: 'admin',
  sessionId: '00000000-0000-7000-8000-000000000002',
  deviceId: '00000000-0000-7000-8000-000000000003',
  authTime: 1,
};
const admin: AuthContext = { ...app, scope: 'admin' };

function contextFor(url: string, auth: AuthContext | undefined, isPublic = false) {
  const reflector = new Reflector();
  reflector.getAllAndOverride = (() => (isPublic ? true : undefined)) as never;
  const request = { url, routeOptions: { url }, auth };
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new AdminSessionGuard(reflector), context };
}

describe('adminSessionError', () => {
  it('needs an admin panel session on /v1/admin routes', () => {
    expect(adminSessionError('/v1/admin/stats', app)).toBe(AdminAuthErrorCode.SessionRequired);
    expect(adminSessionError('/v1/admin/users/:id/ban', admin)).toBeNull();
  });

  it('keeps admin panel sessions out of the app routes', () => {
    expect(adminSessionError('/v1/me/profile', admin)).toBe(AuthErrorCode.Forbidden);
    expect(adminSessionError('/v1/me/profile', app)).toBeNull();
    // `/v1/administrator` is not an admin route.
    expect(adminSessionError('/v1/administrator', app)).toBeNull();
  });

  it('leaves anonymous callers to the other guards', () => {
    expect(adminSessionError('/v1/admin/stats', undefined)).toBeNull();
  });
});

describe('routePath', () => {
  it('uses the route pattern, else the path without its query', () => {
    expect(
      routePath({
        url: '/v1/admin/users/1?x=1',
        routeOptions: { url: '/v1/admin/users/:id' },
      } as never),
    ).toBe('/v1/admin/users/:id');
    expect(routePath({ url: '/v1/admin/stats?range=7d', routeOptions: {} } as never)).toBe(
      '/v1/admin/stats',
    );
  });
});

describe('AdminSessionGuard', () => {
  it('refuses an app session of an admin on an admin route', () => {
    const { guard, context } = contextFor('/v1/admin/settings', app);
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('lets an admin panel session through, and public routes always', () => {
    expect(
      contextFor('/v1/admin/settings', admin).guard.canActivate(
        contextFor('/v1/admin/settings', admin).context,
      ),
    ).toBe(true);
    const open = contextFor('/v1/admin/auth/login', undefined, true);
    expect(open.guard.canActivate(open.context)).toBe(true);
  });
});
