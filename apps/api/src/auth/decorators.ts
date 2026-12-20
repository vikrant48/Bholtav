import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { UserRole } from '@bholtav/shared-types';
import type { FastifyRequest } from 'fastify';
import type { RequestMeta } from './auth.types.js';

export const IS_PUBLIC_KEY = 'bholtav:public';
export const ROLES_KEY = 'bholtav:roles';
export const OPTIONAL_AUTH_KEY = 'bholtav:optional-auth';

/** The route needs no access token. Every other route does (JwtAuthGuard is global). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * The route needs no access token, but a valid one identifies the caller (`@OptionalCurrentAuth()`).
 * A missing, invalid or revoked token is treated as an anonymous caller, never as an error.
 */
export const OptionalAuth = () =>
  applyDecorators(SetMetadata(IS_PUBLIC_KEY, true), SetMetadata(OPTIONAL_AUTH_KEY, true));

/** Only callers with one of these roles may use the route (403 otherwise). */
export const Roles = (...roles: [UserRole, ...UserRole[]]) => SetMetadata(ROLES_KEY, roles);

/** The authenticated caller. Only on routes that are not @Public(). */
export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const auth = context.switchToHttp().getRequest<FastifyRequest>().auth;
  if (auth === undefined) {
    throw new Error('@CurrentAuth() used on a route without authentication');
  }
  return auth;
});

/** The caller on an @OptionalAuth() route: their auth context, or undefined when anonymous. */
export const OptionalCurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<FastifyRequest>().auth,
);

/** Maximum length of a stored user agent (audit_logs_user_agent_check). */
const MAX_USER_AGENT_LENGTH = 512;

/** Client IP, user agent and request ID, for audit logs and per-IP limits. */
export const RequestInfo = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestMeta => {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const userAgent = request.headers['user-agent'];
    return {
      ip: request.ip,
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, MAX_USER_AGENT_LENGTH) : null,
      requestId: request.id.slice(0, 128),
    };
  },
);
