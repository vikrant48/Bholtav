import { Injectable } from '@nestjs/common';
import { RealtimeErrorCode } from '@bholtav/validation';
import {
  AccessTokenVerifier,
  InvalidAccessTokenError,
  type SocketAuth,
} from './access-token.verifier.js';
import { SessionCheckUnavailableError, SessionRevocations } from './session-revocations.js';

/** Access tokens are base64url JWTs; anything else is refused before verification. */
const TOKEN_PATTERN = /^[A-Za-z0-9._-]{1,4096}$/;

/**
 * A refused connection. Socket.IO sends `message` and `data` to the client as `connect_error`;
 * clients read `error.data.code`.
 */
export class RealtimeConnectError extends Error {
  readonly data: { readonly code: RealtimeErrorCode };

  constructor(code: RealtimeErrorCode) {
    super(code);
    this.data = { code };
  }
}

/**
 * Checks the access token a socket sends in its handshake (`auth: { token }`): a valid token of a
 * session that was not signed out. Fails closed when Redis is down.
 */
@Injectable()
export class SocketAuthenticator {
  constructor(
    private readonly tokens: AccessTokenVerifier,
    private readonly revocations: SessionRevocations,
  ) {}

  /** @throws RealtimeConnectError */
  async authenticate(handshakeAuth: unknown, now = Date.now()): Promise<SocketAuth> {
    const token =
      typeof handshakeAuth === 'object' && handshakeAuth !== null
        ? (handshakeAuth as Record<string, unknown>).token
        : undefined;
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
      throw new RealtimeConnectError(RealtimeErrorCode.Unauthenticated);
    }

    let auth: SocketAuth;
    try {
      auth = await this.tokens.verify(token);
    } catch (error) {
      if (error instanceof InvalidAccessTokenError) {
        throw new RealtimeConnectError(RealtimeErrorCode.Unauthenticated);
      }
      throw error;
    }
    if (auth.expiresAt <= now) throw new RealtimeConnectError(RealtimeErrorCode.Unauthenticated);

    if (await this.isRevoked(auth.sessionId)) {
      throw new RealtimeConnectError(RealtimeErrorCode.Unauthenticated);
    }
    return auth;
  }

  /** Whether the session was signed out meanwhile. @throws RealtimeConnectError (Redis down). */
  async isRevoked(sessionId: string): Promise<boolean> {
    try {
      return await this.revocations.isRevoked(sessionId);
    } catch (error) {
      if (error instanceof SessionCheckUnavailableError) {
        throw new RealtimeConnectError(RealtimeErrorCode.Unavailable);
      }
      throw error;
    }
  }
}
