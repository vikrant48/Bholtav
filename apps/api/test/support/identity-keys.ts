import { createHash } from 'node:crypto';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  type JWTVerifyGetKey,
  SignJWT,
} from 'jose';
import { TEST_APPLE_CLIENT_ID, TEST_GOOGLE_CLIENT_ID } from './test-env.js';

/**
 * A stand-in for Google's or Apple's signing keys: tokens signed here verify against `keys`,
 * which tests inject in place of the providers' published key sets.
 */
export interface FakeIdentityProvider {
  readonly keys: JWTVerifyGetKey;
  sign(
    claims: JWTPayload,
    options?: { expiresIn?: string; issuer?: string; audience?: string },
  ): Promise<string>;
}

async function fakeProvider(
  defaultIssuer: string,
  defaultAudience: string,
): Promise<FakeIdentityProvider> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  return {
    keys: createLocalJWKSet({ keys: [jwk] }),
    sign: (claims, options = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
        .setIssuer(options.issuer ?? defaultIssuer)
        .setAudience(options.audience ?? defaultAudience)
        .setIssuedAt()
        .setExpirationTime(options.expiresIn ?? '5m')
        .sign(privateKey),
  };
}

export const fakeGoogle = () => fakeProvider('https://accounts.google.com', TEST_GOOGLE_CLIENT_ID);
export const fakeApple = () => fakeProvider('https://appleid.apple.com', TEST_APPLE_CLIENT_ID);

/** The `nonce` claim Apple puts in the token for a raw nonce. */
export const appleNonceClaim = (rawNonce: string) =>
  createHash('sha256').update(rawNonce).digest('hex');
