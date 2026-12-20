import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@bholtav/shared-types';
import type { AuthContext } from '../auth.types.js';
import { Roles } from '../decorators.js';
import { RolesGuard } from './roles.guard.js';

class Probe {
  @Roles('moderator', 'admin')
  moderate() {}

  @Roles('admin')
  administer() {}

  open() {}
}

function contextFor(handler: keyof Probe, role?: UserRole): ExecutionContext {
  const auth: AuthContext | undefined =
    role === undefined
      ? undefined
      : { userId: 'u', role, sessionId: 's', deviceId: 'd', authTime: 0 };
  return {
    getHandler: () => Reflect.get(Probe.prototype, handler),
    getClass: () => Probe,
    switchToHttp: () => ({ getRequest: () => ({ auth }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('lets every caller through routes without @Roles', () => {
    expect(guard.canActivate(contextFor('open'))).toBe(true);
    expect(guard.canActivate(contextFor('open', 'user'))).toBe(true);
  });

  it('allows exactly the listed roles', () => {
    expect(guard.canActivate(contextFor('moderate', 'moderator'))).toBe(true);
    expect(guard.canActivate(contextFor('moderate', 'admin'))).toBe(true);
    expect(guard.canActivate(contextFor('administer', 'admin'))).toBe(true);
    expect(() => guard.canActivate(contextFor('moderate', 'user'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextFor('administer', 'moderator'))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(contextFor('administer'))).toThrow(ForbiddenException);
  });
});
