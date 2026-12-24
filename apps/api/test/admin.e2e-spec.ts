// Integration test (Step 20): needs the PostgreSQL and Redis from docker-compose.yml.
// Admin panel sign-in (password + TOTP 2FA), the admin session rule, roles and audit logging.
import { randomUUID } from 'node:crypto';
import { and, auditLogs, eq, users } from '@bholtav/db';
import {
  AdminAuthErrorCode,
  AdminErrorCode,
  type AdminLoginResult,
  type AdminMe,
  type AdminSessionResult,
  type AdminSettings,
  type AdminStats,
  ADMIN_AUDIT_ACTIONS,
  AuthErrorCode,
  type AuthSession,
  type Order,
} from '@bholtav/validation';
import type { LightMyRequestResponse } from 'fastify';
import { totpCode } from '../src/admin/auth/totp.js';
import { authHeader, MeHarness, type StaffSession } from './support/me-harness.js';

const harness = new MeHarness('admin-test', '83900');

beforeAll(async () => {
  await harness.start();
});

afterAll(async () => {
  await harness.stop();
});

function expectError(response: LightMyRequestResponse, status: number, code: string): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ message: code });
}

const get = (session: AuthSession | StaffSession, url: string) =>
  harness.app.inject({ method: 'GET', url, headers: authHeader(session) });

describe('admin sign-in', () => {
  it('password + 2FA setup gives an admin session; the next sign-in asks for a code', async () => {
    const admin = await harness.staffSession('admin');
    expect(admin.recoveryCodes).toHaveLength(10);

    const stats = await get(admin, '/v1/admin/stats?range=7d');
    expect(stats.statusCode, stats.body).toBe(200);
    expect(stats.json<AdminStats>().range).toBe('7d');

    const me = await get(admin, '/v1/admin/auth/me');
    expect(me.json<AdminMe>()).toMatchObject({ id: admin.userId, role: 'admin', mfaEnabled: true });

    // Second sign-in: 2FA is set up, so a code is asked for (the setup code's step is used up).
    const login = await harness.app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { email: admin.email, password: admin.password },
    });
    expect(login.statusCode, login.body).toBe(200);
    const challenge = login.json<AdminLoginResult>();
    expect(challenge.step).toBe('mfa');

    const verified = await harness.app.inject({
      method: 'POST',
      url: '/v1/admin/auth/mfa/verify',
      payload: {
        challengeToken: challenge.challengeToken,
        // The next step: the setup code already used the current one.
        code: totpCode(admin.secret, Math.floor(Date.now() / 1000) + 30),
      },
    });
    expect(verified.statusCode, verified.body).toBe(200);
    expect(verified.json<AdminSessionResult>().session.accessToken).toBeTruthy();
    // The refresh token only travels in the admin cookie.
    const cookie = verified.cookies.find((item) => item.name === 'bholtav_admin_refresh');
    expect(cookie).toMatchObject({ httpOnly: true, path: '/v1/admin/auth', sameSite: 'Strict' });
  });

  it('refuses an app session of an admin with admin.session_required', async () => {
    const session = await harness.signIn();
    await harness.db.primary
      .update(users)
      .set({ role: 'admin' })
      .where(eq(users.id, session.user.id));
    const refreshed = await harness.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: session.refreshToken },
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    const appAdmin = refreshed.json<AuthSession>();
    expect(appAdmin.user.role).toBe('admin');

    expectError(await get(appAdmin, '/v1/admin/stats'), 403, AdminAuthErrorCode.SessionRequired);
  });
});

describe('admin roles and audit', () => {
  it('keeps moderators out of settings; a settings change writes one audit row', async () => {
    const moderator = await harness.staffSession('moderator');
    expect((await get(moderator, '/v1/admin/stats')).statusCode).toBe(200);
    expectError(await get(moderator, '/v1/admin/settings'), 403, AuthErrorCode.Forbidden);

    const admin = await harness.staffSession('admin');
    const current = await get(admin, '/v1/admin/settings');
    expect(current.statusCode, current.body).toBe(200);
    const { updatedAt: _ignored, ...marketplace } = current.json<AdminSettings>().marketplace;

    const updated = await harness.app.inject({
      method: 'PUT',
      url: '/v1/admin/settings/marketplace',
      headers: authHeader(admin),
      payload: { ...marketplace, offerExpiryHours: marketplace.offerExpiryHours + 1 },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json<AdminSettings>().marketplace.offerExpiryHours).toBe(
      marketplace.offerExpiryHours + 1,
    );

    const rows = await harness.db.primary
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorUserId, admin.userId),
          eq(auditLogs.action, ADMIN_AUDIT_ACTIONS.MarketplaceSettingsUpdated),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorType: 'admin', entityType: 'marketplace_settings' });
    expect(rows[0]?.metadata).toMatchObject({
      before: { offerExpiryHours: marketplace.offerExpiryHours },
      after: { offerExpiryHours: marketplace.offerExpiryHours + 1 },
    });

    // The public client settings follow at once (the cache is cleared).
    const client = await harness.app.inject({ method: 'GET', url: '/v1/settings/client' });
    expect(client.json<{ offerExpiryHours: number }>().offerExpiryHours).toBe(
      marketplace.offerExpiryHours + 1,
    );
  });

  it('refuses to ban a user with an open order', async () => {
    const admin = await harness.staffSession('admin');
    const seller = await harness.signIn();
    const buyer = await harness.signIn();
    const listing = await harness.listing(seller.user.id);
    const order = await harness.app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { ...authHeader(buyer), 'idempotency-key': randomUUID() },
      payload: { listingId: listing.id, method: 'meet_in_person' },
    });
    expect(order.statusCode, order.body).toBe(201);
    expect(order.json<Order>().status).toBe('awaiting_meetup');

    const ban = await harness.app.inject({
      method: 'POST',
      url: `/v1/admin/users/${seller.user.id}/ban`,
      headers: authHeader(admin),
      payload: { reason: 'Repeated scam reports.' },
    });
    expectError(ban, 409, AdminErrorCode.UserHasOpenOrders);
  });
});
