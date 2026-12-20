import { HttpStatus, type HttpException } from '@nestjs/common';
import { AuthErrorCode } from '@bholtav/validation';
import {
  appleNonceClaim,
  fakeApple,
  fakeGoogle,
  type FakeIdentityProvider,
} from '../../../test/support/identity-keys.js';
import { testEnv } from '../../../test/support/test-env.js';
import { IdentityVerifier } from './identity-verifier.js';

async function rejection(promise: Promise<unknown>): Promise<HttpException> {
  try {
    await promise;
  } catch (error) {
    return error as HttpException;
  }
  throw new Error('expected a rejection');
}

describe('IdentityVerifier', () => {
  let google: FakeIdentityProvider;
  let apple: FakeIdentityProvider;
  let verifier: IdentityVerifier;

  beforeAll(async () => {
    google = await fakeGoogle();
    apple = await fakeApple();
    verifier = new IdentityVerifier(testEnv(), google.keys, apple.keys);
  });

  it('accepts a Google token for our client and returns the verified email', async () => {
    const token = await google.sign({
      sub: 'g-123',
      email: 'Asha@Gmail.com',
      email_verified: true,
    });
    expect(await verifier.verifyGoogle(token)).toEqual({
      subject: 'g-123',
      verifiedEmail: 'asha@gmail.com',
    });
  });

  it('ignores an unverified Google email', async () => {
    const token = await google.sign({ sub: 'g-1', email: 'x@example.com', email_verified: false });
    expect((await verifier.verifyGoogle(token)).verifiedEmail).toBeNull();
  });

  it('rejects tokens for another app, from another issuer, expired, or signed by someone else', async () => {
    const attacker = await fakeGoogle();
    for (const token of [
      await google.sign({ sub: 'g-1' }, { audience: 'other-app.apps.googleusercontent.com' }),
      await google.sign({ sub: 'g-1' }, { issuer: 'https://evil.example.com' }),
      await google.sign({ sub: 'g-1' }, { expiresIn: '-10m' }),
      await attacker.sign({ sub: 'g-1' }),
    ]) {
      const error = await rejection(verifier.verifyGoogle(token));
      expect(error.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
      expect(error.message).toBe(AuthErrorCode.IdentityTokenInvalid);
    }
  });

  it('accepts an Apple token only with the matching nonce (email_verified as a string)', async () => {
    const rawNonce = 'raw-nonce-0123456789';
    const token = await apple.sign({
      sub: 'a-001',
      email: 'relay@privaterelay.appleid.com',
      email_verified: 'true',
      nonce: appleNonceClaim(rawNonce),
    });
    expect(await verifier.verifyApple(token, rawNonce)).toEqual({
      subject: 'a-001',
      verifiedEmail: 'relay@privaterelay.appleid.com',
    });
    const replay = await rejection(verifier.verifyApple(token, 'another-nonce-0123456'));
    expect(replay.message).toBe(AuthErrorCode.IdentityTokenInvalid);
  });

  it('answers 503 when a provider is not configured', async () => {
    const unconfigured = new IdentityVerifier(
      testEnv({ GOOGLE_CLIENT_IDS: '', APPLE_CLIENT_IDS: '' }),
      google.keys,
      apple.keys,
    );
    const error = await rejection(unconfigured.verifyGoogle(await google.sign({ sub: 'g' })));
    expect(error.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(error.message).toBe(AuthErrorCode.ProviderNotConfigured);
  });
});
