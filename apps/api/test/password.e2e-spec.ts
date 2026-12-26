// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
// "Forgot password?" (emailed reset link) and "Change password" (brief 8.28).
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { auditLogs, createDatabase, type Database, eq, users } from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { ApiErrorResponse, AuthSession } from '@bholtav/validation';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.js';
import { EMAIL_PROVIDER, type EmailMessage } from '../src/email/email-provider.js';
import { testEnv } from './support/test-env.js';

/** Keeps the emails instead of sending them. */
class RecordingEmailProvider {
  readonly sent: EmailMessage[] = [];
  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

let database: TestDatabase;
let db: Database;
let env: Env;
let app: NestFastifyApplication;
let email: RecordingEmailProvider;

let counter = 0;
function nextEmail(): string {
  counter += 1;
  return `reset-${String(counter)}@example.com`;
}
function newDevice() {
  counter += 1;
  return { installationId: `pw-install-${String(counter).padStart(4, '0')}`, platform: 'android' };
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-password-e2e' });
  env = testEnv({ DATABASE_URL: database.url, SITE_URL: 'https://bhavbol.test' });
  email = new RecordingEmailProvider();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(EMAIL_PROVIDER)
    .useValue(email)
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

function post(url: string, payload: unknown, session?: AuthSession) {
  return app.inject({
    method: 'POST',
    url: `/v1${url}`,
    payload: payload as object,
    headers: session === undefined ? {} : { authorization: `Bearer ${session.accessToken}` },
  });
}

function errorOf(response: { json: () => unknown }): string {
  return (response.json() as ApiErrorResponse).message;
}

async function signUp(address: string, password = 'the old passphrase'): Promise<AuthSession> {
  const response = await post('/auth/email/register', {
    email: address,
    password,
    device: newDevice(),
  });
  expect(response.statusCode).toBe(201);
  return response.json<AuthSession>();
}

async function signIn(address: string, password: string) {
  return post('/auth/email/login', { email: address, password, device: newDevice() });
}

/** The email is sent after the answer: wait for it. */
async function emailTo(address: string, count = 1): Promise<EmailMessage> {
  for (let i = 0; i < 100; i += 1) {
    const mine = email.sent.filter((message) => message.to === address);
    if (mine.length >= count) return mine[count - 1] as EmailMessage;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No email number ${String(count)} to ${address}`);
}

function tokenOf(message: EmailMessage): string {
  const match = /https:\/\/bhavbol\.test\/reset-password#token=([A-Za-z0-9_-]{43})/.exec(
    message.text,
  );
  if (match?.[1] === undefined) throw new Error('No reset link in the email');
  return match[1];
}

describe('forgot password', () => {
  it('emails a link that sets a new password once, signs out everywhere and verifies the email', async () => {
    const address = nextEmail();
    const session = await signUp(address);

    const requested = await post('/auth/password/forgot', { email: address.toUpperCase() });
    expect(requested.statusCode).toBe(202);
    expect(requested.json()).toEqual({ expiresInMinutes: 30 });
    const token = tokenOf(await emailTo(address));

    const reset = await post('/auth/password/reset', { token, password: 'a brand new passphrase' });
    expect(reset.statusCode).toBe(204);
    // Every earlier session ended, including the refresh token.
    expect((await post('/auth/refresh', { refreshToken: session.refreshToken })).statusCode).toBe(
      401,
    );
    expect((await signIn(address, 'the old passphrase')).statusCode).toBe(401);
    const fresh = await signIn(address, 'a brand new passphrase');
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json<AuthSession>().user.emailVerified).toBe(true);
    // The link works once; the owner is told the password changed.
    const again = await post('/auth/password/reset', { token, password: 'yet another passphrase' });
    expect(errorOf(again)).toBe('auth.reset_link_invalid');
    expect((await emailTo(address, 2)).subject).toBe('Your Bhavbol password was changed');

    const [user] = await db.primary
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, address));
    const actions = await db.primary
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, user?.id ?? ''));
    expect(actions.map((row) => row.action)).toEqual(
      expect.arrayContaining(['auth.password_reset_requested', 'auth.password_reset']),
    );
  });

  it('answers the same for an unknown address and sends nothing', async () => {
    const address = nextEmail();
    const response = await post('/auth/password/forgot', { email: address });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ expiresInMinutes: 30 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(email.sent.filter((message) => message.to === address)).toHaveLength(0);
  });

  it('keeps only the newest link working', async () => {
    const address = nextEmail();
    await signUp(address);
    await post('/auth/password/forgot', { email: address });
    const first = tokenOf(await emailTo(address));
    await post('/auth/password/forgot', { email: address });
    const second = tokenOf(await emailTo(address, 2));

    expect(
      errorOf(
        await post('/auth/password/reset', { token: first, password: 'first new passphrase' }),
      ),
    ).toBe('auth.reset_link_invalid');
    expect(
      (await post('/auth/password/reset', { token: second, password: 'second new passphrase' }))
        .statusCode,
    ).toBe(204);
  });
});

describe('change password', () => {
  it('needs the current password and keeps only this session signed in', async () => {
    const address = nextEmail();
    const here = await signUp(address);
    const elsewhere = (await signIn(address, 'the old passphrase')).json<AuthSession>();

    const wrong = await post(
      '/auth/password/change',
      { currentPassword: 'not my passphrase', newPassword: 'a changed passphrase' },
      here,
    );
    // 400, not 401: the apps must not take it for an expired session.
    expect(wrong.statusCode).toBe(400);
    expect(errorOf(wrong)).toBe('auth.wrong_password');

    const changed = await post(
      '/auth/password/change',
      { currentPassword: 'the old passphrase', newPassword: 'a changed passphrase' },
      here,
    );
    expect(changed.statusCode).toBe(204);
    expect((await post('/auth/refresh', { refreshToken: here.refreshToken })).statusCode).toBe(200);
    expect((await post('/auth/refresh', { refreshToken: elsewhere.refreshToken })).statusCode).toBe(
      401,
    );
    expect((await signIn(address, 'a changed passphrase')).statusCode).toBe(200);
    expect((await emailTo(address)).subject).toBe('Your Bhavbol password was changed');
  });

  it('voids reset links sent for the old password', async () => {
    const address = nextEmail();
    const session = await signUp(address);
    await post('/auth/password/forgot', { email: address });
    const token = tokenOf(await emailTo(address));

    await post(
      '/auth/password/change',
      { currentPassword: 'the old passphrase', newPassword: 'a changed passphrase' },
      session,
    );
    expect(
      errorOf(await post('/auth/password/reset', { token, password: 'link new passphrase' })),
    ).toBe('auth.reset_link_invalid');
  });
});
