import { loadEnv } from './env.js';

const DATABASE_URL = 'postgres://bholtav:secret@localhost:5432/bholtav';
const required = {
  DATABASE_URL,
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a-real-looking-secret-0123456789abcdef',
  OTP_PEPPER: 'another-real-looking-secret-0123456789ab',
  MEDIA_PUBLIC_BASE_URL: 'https://media.example.com/',
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv(required);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      HOST: '0.0.0.0',
      PORT: 4000,
      SWAGGER_ENABLED: false,
      TRUSTED_PROXIES: ['loopback', 'linklocal', 'uniquelocal'],
      DATABASE_URL,
      DATABASE_POOL_MAX: 10,
      DATABASE_READ_POOL_MAX: 10,
      DATABASE_STATEMENT_TIMEOUT_MS: 10_000,
      REDIS_KEY_PREFIX: 'bholtav:',
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_DAYS: 30,
      SMS_PROVIDER: 'console',
      GOOGLE_CLIENT_IDS: [],
      APPLE_CLIENT_IDS: [],
      S3_BUCKET: 'bholtav-media',
      MEDIA_PUBLIC_BASE_URL: 'https://media.example.com',
      OPENSEARCH_URL: 'http://localhost:9200',
      OPENSEARCH_INDEX_PREFIX: 'bholtav',
      SEARCH_REQUEST_TIMEOUT_MS: 2_000,
      SEARCH_CACHE_TTL_SECONDS: 60,
      SEARCH_CACHE_MIN_HITS: 2,
    });
  });

  it('parses provided values', () => {
    const env = loadEnv({
      ...required,
      PORT: '5000',
      SWAGGER_ENABLED: 'true',
      DATABASE_READ_URL: 'postgresql://reader:secret@replica:5432/bholtav',
      GOOGLE_CLIENT_IDS: ' web.apps.googleusercontent.com , android.apps.googleusercontent.com,',
      TRUSTED_PROXIES: '10.0.0.0/8, 127.0.0.1',
    });
    expect(env.PORT).toBe(5000);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.DATABASE_READ_URL).toBe('postgresql://reader:secret@replica:5432/bholtav');
    expect(env.GOOGLE_CLIENT_IDS).toEqual([
      'web.apps.googleusercontent.com',
      'android.apps.googleusercontent.com',
    ]);
    expect(env.TRUSTED_PROXIES).toEqual(['10.0.0.0/8', '127.0.0.1']);
  });

  it('treats empty values as not set', () => {
    const env = loadEnv({
      ...required,
      MUX_TOKEN_ID: '',
      JWT_ACCESS_SECRET_PREVIOUS: '',
      PORT: '',
    });
    expect(env.MUX_TOKEN_ID).toBeUndefined();
    expect(env.JWT_ACCESS_SECRET_PREVIOUS).toBeUndefined();
    expect(env.PORT).toBe(4000);
  });

  it('rejects invalid values with a readable error', () => {
    expect(() => loadEnv({ ...required, PORT: 'not-a-port' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('requires the database, Redis and auth secrets', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ ...required, DATABASE_URL: 'mysql://localhost/bholtav' })).toThrow(
      /DATABASE_URL/,
    );
    expect(() => loadEnv({ ...required, DATABASE_POOL_MAX: '0' })).toThrow(/DATABASE_POOL_MAX/);
    expect(() => loadEnv({ ...required, REDIS_URL: undefined })).toThrow(/REDIS_URL/);
    expect(() => loadEnv({ ...required, MEDIA_PUBLIC_BASE_URL: undefined })).toThrow(
      /MEDIA_PUBLIC_BASE_URL/,
    );
    expect(() => loadEnv({ ...required, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('never allows more than a 15-minute access token', () => {
    expect(() => loadEnv({ ...required, ACCESS_TOKEN_TTL_SECONDS: '901' })).toThrow(
      /ACCESS_TOKEN_TTL_SECONDS/,
    );
  });

  it('needs both OpenSearch credentials or neither', () => {
    expect(() => loadEnv({ ...required, OPENSEARCH_USERNAME: 'admin' })).toThrow(
      /OPENSEARCH_USERNAME/,
    );
    expect(
      loadEnv({ ...required, OPENSEARCH_USERNAME: 'admin', OPENSEARCH_PASSWORD: 'secret' })
        .OPENSEARCH_USERNAME,
    ).toBe('admin');
  });

  it('needs the MSG91 settings when MSG91 sends the SMS', () => {
    expect(() => loadEnv({ ...required, SMS_PROVIDER: 'msg91' })).toThrow(/MSG91_AUTH_KEY/);
    expect(
      loadEnv({
        ...required,
        SMS_PROVIDER: 'msg91',
        MSG91_AUTH_KEY: 'key',
        MSG91_OTP_TEMPLATE_ID: 'template',
      }).MSG91_OTP_VARIABLE,
    ).toBe('otp');
  });

  it('refuses the console SMS sender and local secrets in production', () => {
    const production = {
      ...required,
      NODE_ENV: 'production',
      SMS_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: 'key',
      MSG91_OTP_TEMPLATE_ID: 'template',
      ADMIN_MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM_ADDRESS: 'no-reply@example.com',
      SITE_URL: 'https://example.com/',
    };
    expect(loadEnv(production).NODE_ENV).toBe('production');
    const { ADMIN_MFA_ENCRYPTION_KEY: _key, ...withoutMfaKey } = production;
    expect(() => loadEnv(withoutMfaKey)).toThrow(/ADMIN_MFA_ENCRYPTION_KEY/);
    expect(() =>
      loadEnv({
        ...production,
        ADMIN_MFA_ENCRYPTION_KEY: 'bG9jYWxfb25seV9hZG1pbl9tZmFfa2V5XzAwMDAwMDA=',
      }),
    ).toThrow(/ADMIN_MFA_ENCRYPTION_KEY/);
    expect(() => loadEnv({ ...required, ADMIN_MFA_ENCRYPTION_KEY: 'too-short' })).toThrow(
      /ADMIN_MFA_ENCRYPTION_KEY/,
    );
    expect(() => loadEnv({ ...production, SMS_PROVIDER: 'console' })).toThrow(/SMS_PROVIDER/);
    // Phone sign-in switched off (Step 21: no SMS provider yet) is allowed in production.
    expect(loadEnv({ ...production, SMS_PROVIDER: 'none' }).SMS_PROVIDER).toBe('none');
    expect(() =>
      loadEnv({
        ...production,
        JWT_ACCESS_SECRET: 'local_only_jwt_access_secret_do_not_use_in_production',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('checks the email settings (password reset, brief 8.28)', () => {
    expect(loadEnv(required)).toMatchObject({
      EMAIL_PROVIDER: 'console',
      SITE_URL: 'http://localhost:3000',
    });
    expect(() => loadEnv({ ...required, EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
    const production = {
      ...required,
      NODE_ENV: 'production',
      SMS_PROVIDER: 'none',
      ADMIN_MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      SITE_URL: 'https://example.com/',
    };
    // No email provider yet: "Forgot password?" answers 503, everything else works.
    expect(loadEnv({ ...production, EMAIL_PROVIDER: 'none' }).SITE_URL).toBe('https://example.com');
    expect(() => loadEnv({ ...production, EMAIL_PROVIDER: 'console' })).toThrow(/EMAIL_PROVIDER/);
    expect(() =>
      loadEnv({ ...production, EMAIL_PROVIDER: 'none', SITE_URL: 'http://example.com' }),
    ).toThrow(/SITE_URL/);
  });
});
