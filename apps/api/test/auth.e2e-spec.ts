// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { createHmac } from 'node:crypto';
import { Controller, Get, SerializeOptions } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  auditLogs,
  createDatabase,
  type Database,
  devices,
  eq,
  profiles,
  refreshTokens,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { ApiErrorResponse, AuthSession, AuthUser, OtpChallenge } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { decodeJwt } from 'jose';
import { z } from 'zod';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { Roles } from '../src/auth/decorators.js';
import { APPLE_KEYS, GOOGLE_KEYS } from '../src/auth/identity/identity-verifier.js';
import { SMS_PROVIDER } from '../src/auth/sms/sms-provider.js';
import { TokenService } from '../src/auth/token.service.js';
import type { Env } from '../src/config/env.js';
import { REDIS } from '../src/redis/redis.module.js';
import {
  appleNonceClaim,
  fakeApple,
  fakeGoogle,
  type FakeIdentityProvider,
} from './support/identity-keys.js';
import { RecordingSmsProvider } from './support/recording-sms-provider.js';
import { testEnv } from './support/test-env.js';

const okSchema = z.object({ ok: z.literal(true) });

/** Test-only routes to prove the role guard. */
@Controller('roles-probe')
@SerializeOptions({ schema: okSchema })
class RolesProbeController {
  @Get('staff')
  @Roles('moderator', 'admin')
  staff() {
    return { ok: true as const };
  }

  @Get('admin')
  @Roles('admin')
  admin() {
    return { ok: true as const };
  }
}

let database: TestDatabase;
let db: Database;
let env: Env;
let app: NestFastifyApplication;
let sms: RecordingSmsProvider;
let google: FakeIdentityProvider;
let apple: FakeIdentityProvider;

let phoneCounter = 0;
/** A fresh phone number per test, so per-number limits and cooldowns never interfere. */
function nextPhone(): string {
  phoneCounter += 1;
  return `+9170000${String(phoneCounter).padStart(5, '0')}`;
}

let deviceCounter = 0;
function newDevice(platform: 'android' | 'ios' | 'web' = 'android') {
  deviceCounter += 1;
  return { installationId: `test-install-${String(deviceCounter).padStart(4, '0')}`, platform };
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-auth-e2e' });
  env = testEnv({ DATABASE_URL: database.url });
  sms = new RecordingSmsProvider();
  google = await fakeGoogle();
  apple = await fakeApple();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(env)],
    controllers: [RolesProbeController],
  })
    .overrideProvider(SMS_PROVIDER)
    .useValue(sms)
    .overrideProvider(GOOGLE_KEYS)
    .useValue(google.keys)
    .overrideProvider(APPLE_KEYS)
    .useValue(apple.keys)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await db.close();
  await database.drop();
});

// ---- helpers -------------------------------------------------------------------------------------

function post(url: string, payload: unknown, headers: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: `/v1${url}`, payload: payload as object, headers });
}

function bearer(session: AuthSession) {
  return { authorization: `Bearer ${session.accessToken}` };
}

function me(session: AuthSession) {
  return app.inject({ method: 'GET', url: '/v1/auth/me', headers: bearer(session) });
}

/** Allows another code for this number right away (the 60-second resend wait is not under test). */
async function clearOtpCooldown(phone: string): Promise<void> {
  const id = createHmac('sha256', env.OTP_PEPPER).update(`phone:${phone}`).digest('hex');
  await app.get<Redis>(REDIS).del(`otp:cooldown:${id}`);
}

async function signInWithOtp(phone: string, device = newDevice()): Promise<AuthSession> {
  await clearOtpCooldown(phone);
  const requested = await post('/auth/otp/request', { phone });
  expect(requested.statusCode).toBe(202);
  const verified = await post('/auth/otp/verify', { phone, code: sms.lastCode(phone), device });
  expect(verified.statusCode).toBe(200);
  return verified.json<AuthSession>();
}

async function register(email: string, password = 'a strong passphrase', device = newDevice()) {
  return post('/auth/email/register', { email, password, device });
}

function errorOf(response: { json: () => unknown }): string {
  return (response.json() as ApiErrorResponse).message;
}

// ---- tests ---------------------------------------------------------------------------------------

describe('phone OTP', () => {
  it('sends a code, signs up on the first sign-in and in on the next', async () => {
    const phone = nextPhone();
    const requested = await post('/auth/otp/request', { phone: phone.replace('+91', '0') });
    expect(requested.statusCode).toBe(202);
    expect(requested.json<OtpChallenge>()).toEqual({
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
    });
    expect(sms.lastCode(phone)).toMatch(/^[0-9]{6}$/);

    const first = await post('/auth/otp/verify', {
      phone,
      code: sms.lastCode(phone),
      device: newDevice(),
    });
    expect(first.statusCode).toBe(200);
    const session = first.json<AuthSession>();
    expect(session.isNewUser).toBe(true);
    expect(session.user).toMatchObject({ phone, role: 'user', profileComplete: false });
    expect(session.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(decodeJwt(session.accessToken).exp).toBeDefined();

    const again = await signInWithOtp(phone);
    expect(again.isNewUser).toBe(false);
    expect(again.user.id).toBe(session.user.id);

    const [row] = await db.primary.select().from(users).where(eq(users.id, session.user.id));
    expect(row?.phoneVerifiedAt).toBeInstanceOf(Date);
  });

  it('accepts a code once, rejects wrong codes and voids the code after 5 wrong tries', async () => {
    const phone = nextPhone();
    await post('/auth/otp/request', { phone });
    const code = sms.lastCode(phone);
    const wrong = code === '000000' ? '111111' : '000000';

    const bad = await post('/auth/otp/verify', { phone, code: wrong, device: newDevice() });
    expect(bad.statusCode).toBe(401);
    expect(errorOf(bad)).toBe('auth.otp_invalid');

    const ok = await post('/auth/otp/verify', { phone, code, device: newDevice() });
    expect(ok.statusCode).toBe(200);
    const reused = await post('/auth/otp/verify', { phone, code, device: newDevice() });
    expect(errorOf(reused)).toBe('auth.otp_expired');

    const other = nextPhone();
    await post('/auth/otp/request', { phone: other });
    const otherCode = sms.lastCode(other);
    const otherWrong = otherCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      expect(
        errorOf(
          await post('/auth/otp/verify', { phone: other, code: otherWrong, device: newDevice() }),
        ),
      ).toBe('auth.otp_invalid');
    }
    const locked = await post('/auth/otp/verify', {
      phone: other,
      code: otherCode,
      device: newDevice(),
    });
    expect(errorOf(locked)).toBe('auth.otp_attempts_exceeded');
  });

  it('makes the user wait before another code, with Retry-After', async () => {
    const phone = nextPhone();
    expect((await post('/auth/otp/request', { phone })).statusCode).toBe(202);
    const tooSoon = await post('/auth/otp/request', { phone });
    expect(tooSoon.statusCode).toBe(429);
    expect(errorOf(tooSoon)).toBe('rate_limit.exceeded');
    expect(Number(tooSoon.headers['retry-after'])).toBeGreaterThan(0);
    expect(tooSoon.json<ApiErrorResponse>().retryAfterSeconds).toBeGreaterThan(0);
  });

  it('answers 503 and allows a retry when the SMS cannot be sent', async () => {
    const phone = nextPhone();
    sms.failNext = true;
    const failed = await post('/auth/otp/request', { phone });
    expect(failed.statusCode).toBe(503);
    expect(errorOf(failed)).toBe('auth.sms_unavailable');
    expect((await post('/auth/otp/request', { phone })).statusCode).toBe(202);
  });

  it('rejects numbers that are not Indian mobiles', async () => {
    const response = await post('/auth/otp/request', { phone: '+14155550100' });
    expect(response.statusCode).toBe(400);
  });
});

describe('email + password', () => {
  it('registers, refuses a second account for the address, and signs in', async () => {
    const created = await register('Asha.Rao@Example.com');
    expect(created.statusCode).toBe(201);
    const session = created.json<AuthSession>();
    expect(session.user).toMatchObject({
      email: 'asha.rao@example.com',
      emailVerified: false,
      hasPassword: true,
    });
    const [row] = await db.primary.select().from(users).where(eq(users.id, session.user.id));
    expect(row?.passwordHash).toMatch(/^\$argon2id\$/);

    const duplicate = await register('asha.rao@example.com');
    expect(duplicate.statusCode).toBe(409);
    expect(errorOf(duplicate)).toBe('auth.email_taken');

    const login = await post('/auth/email/login', {
      email: 'ASHA.RAO@example.com',
      password: 'a strong passphrase',
      device: newDevice(),
    });
    expect(login.statusCode).toBe(200);
    expect(login.json<AuthSession>().user.id).toBe(session.user.id);
  });

  it('answers wrong password and unknown email the same way', async () => {
    await register('ravi@example.com');
    const wrong = await post('/auth/email/login', {
      email: 'ravi@example.com',
      password: 'not the passphrase',
      device: newDevice(),
    });
    const unknown = await post('/auth/email/login', {
      email: 'nobody@example.com',
      password: 'a strong passphrase',
      device: newDevice(),
    });
    for (const response of [wrong, unknown]) {
      expect(response.statusCode).toBe(401);
      expect(errorOf(response)).toBe('auth.invalid_credentials');
    }
  });

  it('enforces the password policy on registration', async () => {
    const weak = await register('weak@example.com', 'short');
    expect(weak.statusCode).toBe(400);
    expect(weak.body).toContain('validation.password.too_short');
  });

  it('limits sign-in attempts per email address', async () => {
    await register('target@example.com');
    let last;
    for (let i = 0; i < 11; i += 1) {
      last = await post(
        '/auth/email/login',
        { email: 'target@example.com', password: 'guess number ' + String(i), device: newDevice() },
        // Different addresses: the per-account limit applies regardless of the IP.
        { 'x-forwarded-for': `203.0.113.${String(i + 1)}` },
      );
    }
    expect(last?.statusCode).toBe(429);
  });
});

describe('access and refresh tokens', () => {
  it('protects routes and accepts a valid access token', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/auth/me' })).statusCode).toBe(401);
    const garbage = await app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: 'Bearer not.a.token' },
    });
    expect(garbage.statusCode).toBe(401);

    const session = await signInWithOtp(nextPhone());
    const response = await me(session);
    expect(response.statusCode).toBe(200);
    expect(response.json<AuthUser>().id).toBe(session.user.id);
  });

  it('rotates refresh tokens and revokes the whole session when a used one comes back', async () => {
    const session = await signInWithOtp(nextPhone());
    const first = await post('/auth/refresh', { refreshToken: session.refreshToken });
    expect(first.statusCode).toBe(200);
    const rotated = first.json<AuthSession>();
    expect(rotated.refreshToken).not.toBe(session.refreshToken);
    expect((await me(rotated)).statusCode).toBe(200);

    // The old token again: someone else has a copy.
    const replay = await post('/auth/refresh', { refreshToken: session.refreshToken });
    expect(replay.statusCode).toBe(401);
    expect(errorOf(replay)).toBe('auth.refresh_reused');

    // Both the thief's and the user's tokens of that session are dead now.
    expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(
      401,
    );
    expect((await me(rotated)).statusCode).toBe(401);

    const tokens = await db.primary
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, session.user.id));
    expect(tokens.every((token) => token.revokedAt !== null)).toBe(true);
    expect(tokens.some((token) => token.revokedReason === 'reuse_detected')).toBe(true);
    const events = await db.primary
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, session.user.id));
    expect(events.map((event) => event.action)).toContain('auth.refresh_reuse_detected');
  });

  it('rejects unknown refresh tokens', async () => {
    const response = await post('/auth/refresh', { refreshToken: 'x'.repeat(43) });
    expect(response.statusCode).toBe(401);
    expect(errorOf(response)).toBe('auth.refresh_invalid');
  });

  it('gives web clients the refresh token only as an httpOnly cookie', async () => {
    const phone = nextPhone();
    await post('/auth/otp/request', { phone });
    const signedIn = await post('/auth/otp/verify', {
      phone,
      code: sms.lastCode(phone),
      device: newDevice('web'),
    });
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.json<AuthSession>().refreshToken).toBeUndefined();
    const cookie = signedIn.cookies.find((entry) => entry.name === 'bholtav_refresh');
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/v1/auth',
    });

    const refreshed = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: {},
      cookies: { bholtav_refresh: cookie?.value ?? '' },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json<AuthSession>().refreshToken).toBeUndefined();
    const next = refreshed.cookies.find((entry) => entry.name === 'bholtav_refresh');
    expect(next?.value).not.toBe(cookie?.value);
  });

  it('replaces the previous session when the same device signs in again', async () => {
    const phone = nextPhone();
    const device = newDevice();
    const first = await signInWithOtp(phone, device);
    const second = await signInWithOtp(phone, device);
    expect((await me(first)).statusCode).toBe(401);
    expect((await post('/auth/refresh', { refreshToken: first.refreshToken })).statusCode).toBe(
      401,
    );
    expect((await me(second)).statusCode).toBe(200);
  });
});

describe('sign-out', () => {
  it('logout ends this device only', async () => {
    const phone = nextPhone();
    const phoneApp = await signInWithOtp(phone);
    const tablet = await signInWithOtp(phone);

    const out = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: bearer(phoneApp),
    });
    expect(out.statusCode).toBe(204);
    expect((await me(phoneApp)).statusCode).toBe(401);
    expect((await post('/auth/refresh', { refreshToken: phoneApp.refreshToken })).statusCode).toBe(
      401,
    );
    expect((await me(tablet)).statusCode).toBe(200);
  });

  it('logout-all ends every device', async () => {
    const phone = nextPhone();
    const a = await signInWithOtp(phone);
    const b = await signInWithOtp(phone);

    const out = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout-all',
      headers: bearer(a),
    });
    expect(out.statusCode).toBe(204);
    for (const session of [a, b]) {
      expect((await me(session)).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: session.refreshToken })).statusCode).toBe(
        401,
      );
    }
    const rows = await db.primary.select().from(devices).where(eq(devices.userId, a.user.id));
    expect(rows.every((row) => row.revokedAt !== null && row.pushToken === null)).toBe(true);
  });
});

describe('account deletion', () => {
  it('removes personal data, ends every session, and frees the phone number', async () => {
    const phone = nextPhone();
    const session = await signInWithOtp(phone);
    await db.primary.insert(profiles).values({ userId: session.user.id, displayName: 'Delete Me' });

    const deleted = await app.inject({
      method: 'DELETE',
      url: '/v1/auth/account',
      headers: bearer(session),
    });
    expect(deleted.statusCode).toBe(204);
    expect((await me(session)).statusCode).toBe(401);

    const [row] = await db.primary.select().from(users).where(eq(users.id, session.user.id));
    expect(row).toMatchObject({ status: 'deleted', phone: null, email: null, passwordHash: null });
    expect(
      await db.primary.select().from(profiles).where(eq(profiles.userId, session.user.id)),
    ).toEqual([]);

    const fresh = await signInWithOtp(phone);
    expect(fresh.isNewUser).toBe(true);
    expect(fresh.user.id).not.toBe(session.user.id);
  });

  it('needs a recent sign-in', async () => {
    const session = await signInWithOtp(nextPhone());
    const claims = decodeJwt(session.accessToken);
    const stale = await app.get(TokenService).signAccessToken({
      userId: session.user.id,
      role: 'user',
      sessionId: String(claims.sid),
      deviceId: String(claims.did),
      authTime: Math.floor(Date.now() / 1000) - 3600,
    });
    const response = await app.inject({
      method: 'DELETE',
      url: '/v1/auth/account',
      headers: { authorization: `Bearer ${stale.token}` },
    });
    expect(response.statusCode).toBe(403);
    expect(errorOf(response)).toBe('auth.reauthentication_required');
  });
});

describe('Google and Apple', () => {
  it('signs up with Google and signs in again with the same Google account', async () => {
    const idToken = await google.sign({
      sub: 'google-1',
      email: 'meera@gmail.com',
      email_verified: true,
    });
    const first = await post('/auth/google', { idToken, device: newDevice() });
    expect(first.statusCode).toBe(200);
    const session = first.json<AuthSession>();
    expect(session.isNewUser).toBe(true);
    expect(session.user).toMatchObject({
      email: 'meera@gmail.com',
      emailVerified: true,
      hasPassword: false,
    });

    const again = await post('/auth/google', { idToken, device: newDevice() });
    expect(again.json<AuthSession>()).toMatchObject({
      isNewUser: false,
      user: { id: session.user.id },
    });
  });

  it('takes over an unverified email account for the verified owner (removes the password)', async () => {
    const squatter = (await register('owner@gmail.com')).json<AuthSession>();
    const idToken = await google.sign({
      sub: 'google-owner',
      email: 'owner@gmail.com',
      email_verified: true,
    });

    const response = await post('/auth/google', { idToken, device: newDevice() });
    expect(response.statusCode).toBe(200);
    const session = response.json<AuthSession>();
    expect(session.user).toMatchObject({
      id: squatter.user.id,
      emailVerified: true,
      hasPassword: false,
    });
    // The password holder is signed out and cannot sign in with it any more.
    expect((await me(squatter)).statusCode).toBe(401);
    const login = await post('/auth/email/login', {
      email: 'owner@gmail.com',
      password: 'a strong passphrase',
      device: newDevice(),
    });
    expect(login.statusCode).toBe(401);
  });

  it('rejects Google tokens issued for another app', async () => {
    const idToken = await google.sign(
      { sub: 'google-x' },
      { audience: 'someone-else.apps.googleusercontent.com' },
    );
    const response = await post('/auth/google', { idToken, device: newDevice() });
    expect(response.statusCode).toBe(401);
    expect(errorOf(response)).toBe('auth.identity_token_invalid');
  });

  it('signs in with Apple when the nonce matches', async () => {
    const nonce = 'apple-raw-nonce-123456';
    const identityToken = await apple.sign({ sub: 'apple-1', nonce: appleNonceClaim(nonce) });
    const ok = await post('/auth/apple', { identityToken, nonce, device: newDevice('ios') });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<AuthSession>().user.email).toBeNull();

    const replay = await post('/auth/apple', {
      identityToken,
      nonce: 'a-different-nonce-1234',
      device: newDevice('ios'),
    });
    expect(replay.statusCode).toBe(401);
  });
});

describe('roles', () => {
  it('lets only the listed roles in, using the role from the database at refresh', async () => {
    const session = await signInWithOtp(nextPhone());
    const call = (path: string, s: AuthSession) =>
      app.inject({ method: 'GET', url: `/v1/roles-probe/${path}`, headers: bearer(s) });
    expect((await call('staff', session)).statusCode).toBe(403);

    await db.primary.update(users).set({ role: 'moderator' }).where(eq(users.id, session.user.id));
    const moderator = (
      await post('/auth/refresh', { refreshToken: session.refreshToken })
    ).json<AuthSession>();
    expect(moderator.user.role).toBe('moderator');
    expect((await call('staff', moderator)).statusCode).toBe(200);
    expect((await call('admin', moderator)).statusCode).toBe(403);

    await db.primary.update(users).set({ role: 'admin' }).where(eq(users.id, session.user.id));
    const admin = (
      await post('/auth/refresh', { refreshToken: moderator.refreshToken })
    ).json<AuthSession>();
    expect((await call('admin', admin)).statusCode).toBe(200);
  });

  it('refuses suspended accounts at sign-in and at refresh', async () => {
    const phone = nextPhone();
    const session = await signInWithOtp(phone);
    await db.primary
      .update(users)
      .set({ status: 'suspended' })
      .where(eq(users.id, session.user.id));

    // Step 20: refresh names the reason (the session family is ended all the same).
    const refused = await post('/auth/refresh', { refreshToken: session.refreshToken });
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused)).toBe('auth.account_suspended');
    await clearOtpCooldown(phone);
    await post('/auth/otp/request', { phone });
    const blocked = await post('/auth/otp/verify', {
      phone,
      code: sms.lastCode(phone),
      device: newDevice(),
    });
    expect(blocked.statusCode).toBe(403);
    expect(errorOf(blocked)).toBe('auth.account_suspended');
  });
});

describe('Swagger', () => {
  it('documents every auth endpoint', async () => {
    const { createOpenApiDocument } = await import('../src/openapi/openapi.js');
    const document = createOpenApiDocument(app);
    for (const path of [
      '/v1/auth/otp/request',
      '/v1/auth/otp/verify',
      '/v1/auth/email/register',
      '/v1/auth/email/login',
      '/v1/auth/google',
      '/v1/auth/apple',
      '/v1/auth/refresh',
      '/v1/auth/logout',
      '/v1/auth/logout-all',
      '/v1/auth/account',
      '/v1/auth/me',
    ]) {
      expect(Object.keys(document.paths)).toContain(path);
    }
    expect(document.components?.securitySchemes).toHaveProperty('bearer');
  });
});
