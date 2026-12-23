import { randomUUID } from 'node:crypto';
import { signTestToken, TEST_JWT_SECRET } from '../../test/support/tokens.js';
import { loadEnv } from '../config/env.js';
import { AccessTokenVerifier, InvalidAccessTokenError } from './access-token.verifier.js';

const PREVIOUS = 'local_only_previous_realtime_secret_0123456789abcdef';

function verifier(previous?: string): AccessTokenVerifier {
  return new AccessTokenVerifier(
    loadEnv({
      REDIS_URL: 'redis://localhost:6379',
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      ...(previous === undefined ? {} : { JWT_ACCESS_SECRET_PREVIOUS: previous }),
    }),
  );
}

describe('AccessTokenVerifier', () => {
  it('accepts an API access token and reads user, session and expiry', async () => {
    const userId = randomUUID();
    const sessionId = randomUUID();
    const auth = await verifier().verify(await signTestToken({ userId, sessionId }));
    expect(auth).toMatchObject({ userId, sessionId, role: 'user' });
    expect(auth.expiresAt).toBeGreaterThan(Date.now() + 800_000);
  });

  it('accepts tokens of the previous key during a rotation only', async () => {
    const token = await signTestToken({ userId: randomUUID(), secret: PREVIOUS });
    await expect(verifier().verify(token)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    await expect(verifier(PREVIOUS).verify(token)).resolves.toMatchObject({ role: 'user' });
  });

  it('refuses expired, foreign, mistyped and malformed tokens', async () => {
    const userId = randomUUID();
    const bad = [
      await signTestToken({ userId, expiresInSeconds: -10 }),
      await signTestToken({ userId, secret: 'local_only_someone_elses_secret_0123456789abcdef' }),
      await signTestToken({ userId, typ: 'JWT' }),
      await signTestToken({ userId, issuer: 'someone-else' }),
      await signTestToken({ userId, role: 'superuser' }),
      'not-a-token',
    ];
    for (const token of bad) {
      await expect(verifier().verify(token)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    }
  });
});
