import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import {
  categories,
  createDatabase,
  type Database,
  eq,
  type Listing,
  listings,
  profiles,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type {
  AdminLoginResult,
  AdminMfaSetupResult,
  AuthSession,
  StaffRole,
} from '@bholtav/validation';
import { base32Decode, totpCode } from '../../src/admin/auth/totp.js';
import { configureApp, createFastifyAdapter } from '../../src/app.factory.js';
import { AppModule } from '../../src/app.module.js';
import { PasswordService } from '../../src/auth/password.service.js';
import { SMS_PROVIDER } from '../../src/auth/sms/sms-provider.js';
import type { Env } from '../../src/config/env.js';
import { RecordingSmsProvider } from './recording-sms-provider.js';
import { testEnv } from './test-env.js';

/**
 * Shared set-up of the Step 13 `/v1/me/...` integration tests: a fresh database, the whole app,
 * signed-in users and live listings inserted directly (moderation is the worker's job).
 */
export class MeHarness {
  database!: TestDatabase;
  db!: Database;
  app!: NestFastifyApplication;
  env!: Env;
  categoryId!: string;
  private readonly sms = new RecordingSmsProvider();
  private counter = 0;
  /** What `start()` has opened so far, closed in reverse order by `stop()`. */
  private readonly cleanups: (() => Promise<void>)[] = [];

  /** `name` keeps phone numbers, device IDs and slugs apart between test files. */
  constructor(
    private readonly name: string,
    private readonly phonePrefix: string,
  ) {}

  /**
   * `configure` may replace more providers (e.g. the payment gateway with a test implementation).
   */
  async start(
    overrides: Record<string, string> = {},
    configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
  ): Promise<void> {
    this.database = await createTestDatabase({ migrate: true });
    this.cleanups.push(() => this.database.drop());
    this.db = createDatabase({
      url: this.database.url,
      applicationName: `bholtav-api-${this.name}`,
    });
    this.cleanups.push(() => this.db.close());
    this.env = testEnv({ DATABASE_URL: this.database.url, ...overrides });
    const [category] = await this.db.primary
      .insert(categories)
      .values({ slug: `${this.name}-mobiles`, name: { en: 'Mobiles' }, attributeSchema: [] })
      .returning();
    if (category === undefined) throw new Error('no category');
    this.categoryId = category.id;

    const moduleRef = await configure(
      Test.createTestingModule({ imports: [AppModule.register(this.env)] })
        .overrideProvider(SMS_PROVIDER)
        .useValue(this.sms),
    ).compile();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    this.app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(), {
      rawBody: true,
    });
    this.cleanups.push(() => this.app.close());
    await configureApp(this.app, this.env);
    await this.app.init();
    await this.app.getHttpAdapter().getInstance().ready();
  }

  /** Also after a failed `start()`: closes what was opened, so only the real error is reported. */
  async stop(): Promise<void> {
    for (const cleanup of this.cleanups.splice(0).reverse()) await cleanup();
  }

  async signIn(): Promise<AuthSession> {
    this.counter += 1;
    const phone = `+91${this.phonePrefix}${String(this.counter).padStart(5, '0')}`;
    await this.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
    const response = await this.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: this.sms.lastCode(phone),
        device: { installationId: `${this.name}-${String(this.counter)}`, platform: 'android' },
      },
    });
    return response.json<AuthSession>();
  }

  /**
   * A staff member signed in to the admin panel (email + password, 2FA set up with a code computed
   * from the returned secret): the session every `/v1/admin/*` route needs.
   */
  async staffSession(role: StaffRole): Promise<StaffSession> {
    this.counter += 1;
    const email = `${this.name}-${role}-${String(this.counter)}@staff.test`;
    const password = 'correct horse battery staple';
    const passwordHash = await new PasswordService().hash(password);
    const [user] = await this.db.primary
      .insert(users)
      .values({ email, emailVerifiedAt: new Date(), passwordHash, role })
      .returning({ id: users.id });
    if (user === undefined) throw new Error('no staff user');
    await this.db.primary
      .insert(profiles)
      .values({ userId: user.id, displayName: `Staff ${role}` });

    const login = await this.app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email, password },
    });
    const challenge = login.json<AdminLoginResult>();
    if (challenge.step !== 'mfa_setup') throw new Error(`unexpected login step ${login.body}`);
    const secret = base32Decode(challenge.secret);
    const setup = await this.app.inject({
      method: 'POST',
      url: '/v1/admin/auth/mfa/setup',
      payload: {
        challengeToken: challenge.challengeToken,
        code: totpCode(secret, Math.floor(Date.now() / 1000)),
      },
    });
    if (setup.statusCode !== 200) throw new Error(`2FA setup failed: ${setup.body}`);
    const result = setup.json<AdminMfaSetupResult>();
    return {
      userId: user.id,
      email,
      password,
      secret,
      accessToken: result.session.accessToken,
      recoveryCodes: result.recoveryCodes,
    };
  }

  /** A complete listing of the seller, moved to `status` the way moderation does. */
  async listing(
    sellerId: string,
    options: {
      status?: 'active' | 'reserved' | 'sold' | 'archived';
      pricePaise?: number;
      title?: string;
    } = {},
  ): Promise<Listing> {
    const [row] = await this.db.primary
      .insert(listings)
      .values({
        sellerId,
        categoryId: this.categoryId,
        title: options.title ?? 'Samsung Galaxy S21 phone',
        description: 'Good phone, used for a year, with the box and the charger.',
        condition: 'good',
        pricePaise: options.pricePaise ?? 1_500_000,
        location: { lat: 19.13642, lng: 72.82961 },
        locality: 'Andheri',
      })
      .returning();
    if (row === undefined) throw new Error('no listing');
    const now = new Date();
    await this.setStatus(row.id, { status: 'pending_review', submittedAt: now });
    await this.setStatus(row.id, {
      status: 'active',
      publishedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 24 * 3600_000),
    });
    if (options.status !== undefined && options.status !== 'active') {
      await this.setStatus(row.id, { status: options.status });
    }
    const [current] = await this.db.primary.select().from(listings).where(eq(listings.id, row.id));
    if (current === undefined) throw new Error('listing vanished');
    return current;
  }

  /**
   * Updates the listing directly. A status change has to follow the lifecycle the database enforces
   * (see migration 0009): `sold` and `archived` get the time stamp their CHECK needs, as the
   * services set it, unless the caller gives one.
   */
  async setStatus(id: string, values: Partial<typeof listings.$inferInsert>): Promise<void> {
    const now = new Date();
    const stamps: Partial<typeof listings.$inferInsert> =
      values.status === 'sold'
        ? { soldAt: now }
        : values.status === 'archived'
          ? { archivedAt: now }
          : {};
    await this.db.primary
      .update(listings)
      .set({ ...stamps, ...values })
      .where(eq(listings.id, id));
  }
}

export interface StaffSession {
  readonly userId: string;
  readonly email: string;
  readonly password: string;
  readonly secret: Buffer;
  readonly accessToken: string;
  readonly recoveryCodes: readonly string[];
}

export const authHeader = (session: AuthSession | StaffSession) => ({
  authorization: `Bearer ${session.accessToken}`,
});
