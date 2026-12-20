import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthErrorCode } from '@bholtav/validation';
import { createRemoteJWKSet, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { ENV, type Env } from '../../config/env.js';

/** What a verified Google/Apple token tells us about the person. */
export interface VerifiedIdentity {
  readonly subject: string;
  /** Only set when the provider says the address is verified. */
  readonly verifiedEmail: string | null;
}

/** Key sets for verifying provider tokens (replaced by local keys in tests). */
export const GOOGLE_KEYS = Symbol('GOOGLE_KEYS');
export const APPLE_KEYS = Symbol('APPLE_KEYS');

export const googleKeysProvider = {
  provide: GOOGLE_KEYS,
  useFactory: (): JWTVerifyGetKey =>
    createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),
};
export const appleKeysProvider = {
  provide: APPLE_KEYS,
  useFactory: (): JWTVerifyGetKey =>
    createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys')),
};

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const APPLE_ISSUER = 'https://appleid.apple.com';

function verifiedEmail(payload: JWTPayload): string | null {
  const { email } = payload;
  const verified = payload.email_verified;
  // Apple sends email_verified as the string "true".
  if (typeof email === 'string' && (verified === true || verified === 'true')) {
    return email.trim().toLowerCase();
  }
  return null;
}

/**
 * Verifies Google ID tokens and Apple identity tokens on the server (signature against the
 * provider's published keys, issuer, audience = our client IDs, expiry).
 */
@Injectable()
export class IdentityVerifier {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(GOOGLE_KEYS) private readonly googleKeys: JWTVerifyGetKey,
    @Inject(APPLE_KEYS) private readonly appleKeys: JWTVerifyGetKey,
  ) {}

  async verifyGoogle(idToken: string): Promise<VerifiedIdentity> {
    if (this.env.GOOGLE_CLIENT_IDS.length === 0) {
      throw new ServiceUnavailableException(AuthErrorCode.ProviderNotConfigured);
    }
    const payload = await this.verify(
      idToken,
      this.googleKeys,
      GOOGLE_ISSUERS,
      this.env.GOOGLE_CLIENT_IDS,
    );
    return { subject: this.subject(payload), verifiedEmail: verifiedEmail(payload) };
  }

  /** `rawNonce` is the value the client kept; Apple's token carries its SHA-256 (hex). */
  async verifyApple(identityToken: string, rawNonce: string): Promise<VerifiedIdentity> {
    if (this.env.APPLE_CLIENT_IDS.length === 0) {
      throw new ServiceUnavailableException(AuthErrorCode.ProviderNotConfigured);
    }
    const payload = await this.verify(
      identityToken,
      this.appleKeys,
      [APPLE_ISSUER],
      this.env.APPLE_CLIENT_IDS,
    );
    const expectedNonce = createHash('sha256').update(rawNonce).digest('hex');
    if (payload.nonce !== expectedNonce) {
      throw new UnauthorizedException(AuthErrorCode.IdentityTokenInvalid);
    }
    return { subject: this.subject(payload), verifiedEmail: verifiedEmail(payload) };
  }

  private async verify(
    token: string,
    keys: JWTVerifyGetKey,
    issuers: string[],
    audiences: string[],
  ): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: issuers,
        audience: audiences,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'iat'],
        clockTolerance: 30,
      });
      return payload;
    } catch {
      throw new UnauthorizedException(AuthErrorCode.IdentityTokenInvalid);
    }
  }

  private subject(payload: JWTPayload): string {
    const { sub } = payload;
    if (typeof sub !== 'string' || sub.length === 0 || sub.length > 255) {
      throw new UnauthorizedException(AuthErrorCode.IdentityTokenInvalid);
    }
    return sub;
  }
}
