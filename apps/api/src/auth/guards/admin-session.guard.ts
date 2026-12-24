import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminAuthErrorCode, AuthErrorCode } from '@bholtav/validation';
import type { FastifyRequest } from 'fastify';
import { IS_PUBLIC_KEY } from '../decorators.js';
import type { AuthContext } from '../auth.types.js';

/** Routes of the admin panel (Step 20). */
const ADMIN_PREFIX = '/v1/admin/';

/** The route pattern (`/v1/admin/users/:id`), or the path without the query string. */
export function routePath(request: Pick<FastifyRequest, 'url' | 'routeOptions'>): string {
  const pattern = request.routeOptions.url;
  if (typeof pattern === 'string' && pattern.length > 0) return pattern;
  const query = request.url.indexOf('?');
  return query === -1 ? request.url : request.url.slice(0, query);
}

export function isAdminRoute(path: string): boolean {
  return path.startsWith(ADMIN_PREFIX);
}

/**
 * Pure rule of AdminSessionGuard: which error (if any) a signed-in caller gets on a route.
 * - `/v1/admin/*` (signed-in routes only; the sign-in steps are public) needs an admin panel
 *   session (`scope: 'admin'`: password + authenticator code on an `admin` device). A normal app
 *   session, even of an admin, gets 403 `admin.session_required`.
 * - Admin panel sessions are for the admin panel only: any other signed-in route answers 403
 *   `auth.forbidden` (a stolen admin token cannot act in the apps).
 */
export function adminSessionError(path: string, auth: AuthContext | undefined): string | null {
  if (auth === undefined) return null;
  const admin = isAdminRoute(path);
  if (admin && auth.scope !== 'admin') return AdminAuthErrorCode.SessionRequired;
  if (!admin && auth.scope === 'admin') return AuthErrorCode.Forbidden;
  return null;
}

/**
 * Global guard after JwtAuthGuard and before RolesGuard (user decision, Step 20): every
 * `/v1/admin/*` route needs an admin panel session with 2FA, AND the role of `@Roles(...)`.
 * Applies to every admin controller, including the Step 17/19 ones, by path, so a new admin
 * route cannot forget it.
 */
@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const error = adminSessionError(routePath(request), request.auth);
    if (error !== null) throw new ForbiddenException(error);
    return true;
  }
}
