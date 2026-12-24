import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { USER_ROLES, type UserRole } from '@bholtav/shared-types';
import { errors, jwtVerify, SignJWT } from 'jose';
import { ENV, type Env } from '../config/env.js';
import type { AuthContext } from './auth.types.js';

const ISSUER = 'bholtav-api';
const AUDIENCE = 'bholtav';
const ALGORITHM = 'HS256';

export interface SignedAccessToken {
  readonly token: string;
  readonly expiresAt: Date;
}

/** Thrown for any access token that is not valid (expired, wrong signature, malformed, ...). */
export class InvalidAccessTokenError extends Error {}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

/**
 * Access tokens: short-lived (≤ 15 min) HS256 JWTs. Refresh tokens: 256 random bits, of which only
 * a SHA-256 hash is stored. Key rotation: tokens signed with JWT_ACCESS_SECRET_PREVIOUS stay valid.
 */
@Injectable()
export class TokenService {
  private readonly currentKey: Uint8Array;
  private readonly previousKey: Uint8Array | undefined;

  constructor(@Inject(ENV) private readonly env: Env) {
    const encoder = new TextEncoder();
    this.currentKey = encoder.encode(env.JWT_ACCESS_SECRET);
    this.previousKey =
      env.JWT_ACCESS_SECRET_PREVIOUS === undefined
        ? undefined
        : encoder.encode(env.JWT_ACCESS_SECRET_PREVIOUS);
  }

  get accessTokenTtlSeconds(): number {
    return this.env.ACCESS_TOKEN_TTL_SECONDS;
  }

  async signAccessToken(context: AuthContext, now = new Date()): Promise<SignedAccessToken> {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const expiresAtSeconds = issuedAt + this.env.ACCESS_TOKEN_TTL_SECONDS;
    const token = await new SignJWT({
      role: context.role,
      sid: context.sessionId,
      did: context.deviceId,
      auth_time: context.authTime,
      // Admin panel sessions: password + authenticator code (RFC 8176 `amr` values).
      ...(context.scope === 'admin' ? { scp: 'admin', amr: ['pwd', 'otp'] } : {}),
    })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'at+jwt' })
      .setSubject(context.userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAtSeconds)
      .setJti(randomUUID())
      .sign(this.currentKey);
    return { token, expiresAt: new Date(expiresAtSeconds * 1000) };
  }

  async verifyAccessToken(token: string): Promise<AuthContext> {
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

  /** A new refresh token and the hash to store. */
  createRefreshToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hashRefreshToken(token) };
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async verifyWith(token: string, key: Uint8Array): Promise<AuthContext> {
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALGORITHM],
      typ: 'at+jwt',
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    const { sub, role, sid, did, scp } = payload;
    const authTime = payload.auth_time;
    if (
      typeof sub !== 'string' ||
      !isUserRole(role) ||
      typeof sid !== 'string' ||
      typeof did !== 'string' ||
      typeof authTime !== 'number' ||
      (scp !== undefined && scp !== 'admin')
    ) {
      throw new InvalidAccessTokenError();
    }
    const context: AuthContext = { userId: sub, role, sessionId: sid, deviceId: did, authTime };
    return scp === 'admin' ? { ...context, scope: 'admin' } : context;
  }
}
