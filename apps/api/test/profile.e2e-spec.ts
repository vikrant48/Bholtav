// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { AuthSession, AuthUser, MyProfile } from '@bholtav/validation';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER } from '../src/auth/sms/sms-provider.js';
import { RecordingSmsProvider } from './support/recording-sms-provider.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let app: NestFastifyApplication;
const sms = new RecordingSmsProvider();
let counter = 0;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  const env = testEnv({ DATABASE_URL: database.url });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(SMS_PROVIDER)
    .useValue(sms)
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await database.drop();
});

async function signIn(): Promise<AuthSession> {
  counter += 1;
  const phone = `+9180000${String(counter).padStart(5, '0')}`;
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/otp/verify',
    payload: {
      phone,
      code: sms.lastCode(phone),
      device: { installationId: `profile-test-${String(counter)}`, platform: 'android' },
    },
  });
  return response.json<AuthSession>();
}

const auth = (session: AuthSession) => ({ authorization: `Bearer ${session.accessToken}` });

describe('/v1/me/profile', () => {
  it('needs a signed-in user', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/me/profile' })).statusCode).toBe(401);
  });

  it('is 404 until set up, then saves and returns the profile', async () => {
    const session = await signIn();
    const missing = await app.inject({
      method: 'GET',
      url: '/v1/me/profile',
      headers: auth(session),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<{ message: string }>().message).toBe('profile.not_found');

    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: auth(session),
      payload: {
        displayName: ' Priya ',
        defaultLocation: { lat: 19.1364, lng: 72.8296 },
        defaultLocality: 'Andheri West, Mumbai',
        preferredLanguage: 'hi',
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<MyProfile>()).toMatchObject({
      displayName: 'Priya',
      avatarKey: null,
      defaultLocality: 'Andheri West, Mumbai',
      preferredLanguage: 'hi',
    });
    expect(saved.json<MyProfile>().defaultLocation?.lat).toBeCloseTo(19.1364, 6);

    const me = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: auth(session) });
    expect(me.json<AuthUser>().profileComplete).toBe(true);

    const edited = await app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: auth(session),
      payload: {
        displayName: 'Priya S',
        defaultLocation: null,
        defaultLocality: null,
        preferredLanguage: 'en',
      },
    });
    expect(edited.json<MyProfile>()).toMatchObject({
      displayName: 'Priya S',
      defaultLocation: null,
      preferredLanguage: 'en',
    });
  });

  it('validates the profile with the shared schema', async () => {
    const session = await signIn();
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: auth(session),
      payload: {
        displayName: '   ',
        defaultLocation: null,
        defaultLocality: null,
        preferredLanguage: 'fr',
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('validation.display_name.required');
  });
});
