import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthErrorCode } from '@bholtav/validation';
import type { FastifyRequest } from 'fastify';
import { IS_PUBLIC_KEY } from '../decorators.js';
import { SessionRevocations } from '../session-revocations.js';
import { InvalidAccessTokenError, TokenService } from '../token.service.js';

/**
 * Global guard: every route needs a valid `Authorization: Bearer <access token>` unless it is
 * marked @Public(). A token of a signed-out session is rejected even before it expires.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly revocations: SessionRevocations,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9._-]+)$/.exec(header) : null;
    if (match?.[1] === undefined) throw new UnauthorizedException(AuthErrorCode.Unauthenticated);

    let auth;
    try {
      auth = await this.tokens.verifyAccessToken(match[1]);
    } catch (error) {
      if (error instanceof InvalidAccessTokenError) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      throw error;
    }
    if (await this.revocations.isRevoked(auth.sessionId)) {
      throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
    }
    request.auth = auth;
    return true;
  }
}
