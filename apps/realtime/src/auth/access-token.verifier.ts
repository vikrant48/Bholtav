import { Inject, Injectable } from '@nestjs/common';
import { USER_ROLES, type UserRole } from '@bholtav/shared-types';
import { errors, jwtVerify } from 'jose';
import { ENV, type Env } from '../config/env.js';

/*
 * Access-token verification, identical to the API's TokenService.verifyAccessToken
 * (apps/api/src/auth/token.service.ts): HS256, issuer `bholtav-api`, audience `bholtav`,
 * `typ: at+jwt`, claims sub/role/sid/did/auth_time, and the previous key during a rotation.
 * Keep both in step. TODO(Step 23): move token verification and the session blocklist into a
 * shared package used by the API and this service.
 */
const ISSUER = 'bholtav-api';
const AUDIENCE = 'bholtav';
const ALGORITHM = 'HS256';

/** Who a socket belongs to. */
export interface SocketAuth {
  readonly userId: string;
  readonly role: UserRole;
  /** Refresh-token family of the sign-in (checked against the signed-out sessions). */
  readonly sessionId: string;
  readonly deviceId: string;
  /** When the access token expires (Unix milliseconds): the socket is closed then. */
  readonly expiresAt: number;
}

/** Any access token that is not valid (expired, wrong signature, malformed, ...). */
export class InvalidAccessTokenError extends Error {}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

@Injectable()
export class AccessTokenVerifier {
  private readonly currentKey: Uint8Array;
  private readonly previousKey: Uint8Array | undefined;

  constructor(@Inject(ENV) env: Env) {
    const encoder = new TextEncoder();
    this.currentKey = encoder.encode(env.JWT_ACCESS_SECRET);
    this.previousKey =
      env.JWT_ACCESS_SECRET_PREVIOUS === undefined
        ? undefined
        : encoder.encode(env.JWT_ACCESS_SECRET_PREVIOUS);
  }

  /** @throws InvalidAccessTokenError */
  async verify(token: string): Promise<SocketAuth> {
    try {
      return await this.verifyWith(token, this.currentKey);
    } catch (error) {
      if (
        this.previousKey !== undefined &&
        error instanceof errors.JWSSignatureVerificationFailed
      ) {
        try {
          return await this.verifyWith(token, this.previousKey);
        } catch {
          throw new InvalidAccessTokenError();
        }
      }
      throw new InvalidAccessTokenError();
    }
  }

  private async verifyWith(token: string, key: Uint8Array): Promise<SocketAuth> {
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALGORITHM],
      typ: 'at+jwt',
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    const { sub, role, sid, did, exp } = payload;
    if (
      typeof sub !== 'string' ||
      !isUserRole(role) ||
      typeof sid !== 'string' ||
      typeof did !== 'string' ||
      typeof payload.auth_time !== 'number' ||
      typeof exp !== 'number'
    ) {
      throw new InvalidAccessTokenError();
    }
    return { userId: sub, role, sessionId: sid, deviceId: did, expiresAt: exp * 1000 };
  }
}
