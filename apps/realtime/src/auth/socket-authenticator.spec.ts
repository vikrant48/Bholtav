import { randomUUID } from 'node:crypto';
import { RealtimeErrorCode } from '@bholtav/validation';
import type { AccessTokenVerifier, SocketAuth } from './access-token.verifier.js';
import { InvalidAccessTokenError } from './access-token.verifier.js';
import { SessionCheckUnavailableError, type SessionRevocations } from './session-revocations.js';
import { RealtimeConnectError, SocketAuthenticator } from './socket-authenticator.js';

const AUTH: SocketAuth = {
  userId: randomUUID(),
  role: 'user',
  sessionId: randomUUID(),
  deviceId: randomUUID(),
  expiresAt: Date.now() + 600_000,
};

function authenticator(options: {
  verify?: () => Promise<SocketAuth>;
  isRevoked?: () => Promise<boolean>;
}): SocketAuthenticator {
  const tokens = { verify: options.verify ?? (() => Promise.resolve(AUTH)) };
  const revocations = { isRevoked: options.isRevoked ?? (() => Promise.resolve(false)) };
  return new SocketAuthenticator(
    tokens as unknown as AccessTokenVerifier,
    revocations as unknown as SessionRevocations,
  );
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof RealtimeConnectError ? error.data.code : 'other';
  }
}

describe('SocketAuthenticator', () => {
  it('accepts a valid token of a signed-in session', async () => {
    await expect(authenticator({}).authenticate({ token: 'a.b.c' })).resolves.toBe(AUTH);
  });

  it('refuses a missing or malformed token without verifying it', async () => {
    const verify = vi.fn(() => Promise.resolve(AUTH));
    const subject = authenticator({ verify });
    for (const handshake of [undefined, null, {}, { token: 42 }, { token: '' }, { token: 'a b' }]) {
      expect(await codeOf(subject.authenticate(handshake))).toBe(RealtimeErrorCode.Unauthenticated);
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses invalid, expired and signed-out tokens', async () => {
    expect(
      await codeOf(
        authenticator({ verify: () => Promise.reject(new InvalidAccessTokenError()) }).authenticate(
          { token: 'a.b.c' },
        ),
      ),
    ).toBe(RealtimeErrorCode.Unauthenticated);
    expect(
      await codeOf(
        authenticator({
          verify: () => Promise.resolve({ ...AUTH, expiresAt: Date.now() - 1 }),
        }).authenticate({ token: 'a.b.c' }),
      ),
    ).toBe(RealtimeErrorCode.Unauthenticated);
    expect(
      await codeOf(
        authenticator({ isRevoked: () => Promise.resolve(true) }).authenticate({ token: 'a.b.c' }),
      ),
    ).toBe(RealtimeErrorCode.Unauthenticated);
  });

  it('fails closed when the signed-out sessions cannot be checked', async () => {
    expect(
      await codeOf(
        authenticator({
          isRevoked: () => Promise.reject(new SessionCheckUnavailableError()),
        }).authenticate({ token: 'a.b.c' }),
      ),
    ).toBe(RealtimeErrorCode.Unavailable);
  });
});
