import { SignJWT } from 'jose';
import { testEnv } from '../../test/support/test-env.js';
import type { AuthContext } from './auth.types.js';
import { InvalidAccessTokenError, TokenService } from './token.service.js';

const context: AuthContext = {
  userId: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e5f',
  role: 'moderator',
  sessionId: '6f1c2a9e-1b8e-4c55-9c3e-3b7f0e2d4a11',
  deviceId: '01936f3e-8a5b-7c2d-9e1f-0a1b2c3d4e60',
  authTime: 1_800_000_000,
};

describe('TokenService', () => {
  const env = testEnv();
  const tokens = new TokenService(env);

  it('signs access tokens that verify back to the same caller, valid for the configured TTL', async () => {
    const now = new Date();
    const { token, expiresAt } = await tokens.signAccessToken(context, now);
    expect(await tokens.verifyAccessToken(token)).toEqual(context);
    expect(Math.round((expiresAt.getTime() - now.getTime()) / 1000)).toBeLessThanOrEqual(900);
  });

  it('rejects expired, foreign and tampered tokens', async () => {
    const old = await tokens.signAccessToken(context, new Date(Date.now() - 3_600_000));
    await expect(tokens.verifyAccessToken(old.token)).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );

    const other = new TokenService(testEnv({ JWT_ACCESS_SECRET: 'x'.repeat(40) }));
    const foreign = await other.signAccessToken(context);
    await expect(tokens.verifyAccessToken(foreign.token)).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );

    const { token } = await tokens.signAccessToken(context);
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()) as object;
    const forged = Buffer.from(JSON.stringify({ ...claims, role: 'admin' })).toString('base64url');
    await expect(
      tokens.verifyAccessToken(`${header ?? ''}.${forged}.${signature ?? ''}`),
    ).rejects.toBeInstanceOf(InvalidAccessTokenError);
  });

  it('rejects tokens signed with "none" or a different token type', async () => {
    const key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
    const idToken = await new SignJWT({ role: 'admin', sid: 's', did: 'd', auth_time: 1 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(context.userId)
      .setIssuer('bholtav-api')
      .setAudience('bholtav')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key);
    await expect(tokens.verifyAccessToken(idToken)).rejects.toBeInstanceOf(InvalidAccessTokenError);
    const unsigned = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString('base64url')}.${
      idToken.split('.')[1] ?? ''
    }.`;
    await expect(tokens.verifyAccessToken(unsigned)).rejects.toBeInstanceOf(
      InvalidAccessTokenError,
    );
  });

  it('accepts tokens of the previous key during a key rotation', async () => {
    const previousSecret = 'p'.repeat(40);
    const before = new TokenService(testEnv({ JWT_ACCESS_SECRET: previousSecret }));
    const { token } = await before.signAccessToken(context);
    const rotated = new TokenService(
      testEnv({ JWT_ACCESS_SECRET: 'n'.repeat(40), JWT_ACCESS_SECRET_PREVIOUS: previousSecret }),
    );
    expect(await rotated.verifyAccessToken(token)).toEqual(context);
  });

  it('creates 256-bit refresh tokens and stores only their SHA-256', () => {
    const { token, hash } = tokens.createRefreshToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens.hashRefreshToken(token)).toBe(hash);
    expect(tokens.createRefreshToken().token).not.toBe(token);
  });
});
