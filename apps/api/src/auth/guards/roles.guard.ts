import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@bholtav/shared-types';
import { AuthErrorCode } from '@bholtav/validation';
import type { FastifyRequest } from 'fastify';
import { ROLES_KEY } from '../decorators.js';

/**
 * Enforces @Roles(...) after JwtAuthGuard. Roles are listed explicitly (no implied hierarchy),
 * so `@Roles('moderator', 'admin')` is what lets both in.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<readonly UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles === undefined) return true;
    const auth = context.switchToHttp().getRequest<FastifyRequest>().auth;
    if (auth === undefined || !roles.includes(auth.role)) {
      throw new ForbiddenException(AuthErrorCode.Forbidden);
    }
    return true;
  }
}
