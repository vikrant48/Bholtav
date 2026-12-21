// Integration test: needs the PostgreSQL and Redis from docker-compose.yml. Alerts are written
// by the worker; here they are inserted directly.
import { randomUUID } from 'node:crypto';
import { eq, notifications } from '@bholtav/db';
import type { AuthSession, NotificationsPage, UnreadCount } from '@bholtav/validation';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('notifications-test', '83400');

beforeAll(async () => {
  await harness.start();
});

afterAll(async () => {
  await harness.stop();
});

/** Inserts alerts for the user, one second apart (the last one newest); returns their IDs. */
async function insertAlerts(userId: string, total: number, ageDays = 0): Promise<string[]> {
  const base = Date.now() - ageDays * 24 * 3600_000 - total * 1000;
  const rows = await harness.db.primary
    .insert(notifications)
    .values(
      Array.from({ length: total }, (_, index) => ({
        userId,
        type: 'favorite.price_drop' as const,
        data: {
          listingId: randomUUID(),
          listingTitle: `Phone ${String(index)}`,
          previousPricePaise: 1_500_000,
          pricePaise: 1_200_000,
        },
        createdAt: new Date(base + index * 1000),
      })),
    )
    .returning({ id: notifications.id });
  return rows.map((row) => row.id);
}

async function page(session: AuthSession, query = ''): Promise<NotificationsPage> {
  const response = await harness.app.inject({
    method: 'GET',
    url: `/v1/me/notifications${query}`,
    headers: authHeader(session),
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return response.json<NotificationsPage>();
}

async function unread(session: AuthSession): Promise<number> {
  const response = await harness.app.inject({
    method: 'GET',
    url: '/v1/me/notifications/unread-count',
    headers: authHeader(session),
  });
  expect(response.statusCode).toBe(200);
  return response.json<UnreadCount>().unreadCount;
}

const markRead = (session: AuthSession, payload: Record<string, unknown>) =>
  harness.app.inject({
    method: 'POST',
    url: '/v1/me/notifications/read',
    headers: authHeader(session),
    payload,
  });

describe('/v1/me/notifications', () => {
  it('needs a signed-in user', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/me/notifications' });
    expect(response.statusCode).toBe(401);
  });

  it('lists the caller’s alerts newest first, with a cursor and the unread count', async () => {
    const user = await harness.signIn();
    const other = await harness.signIn();
    const ids = await insertAlerts(user.user.id, 3);
    await insertAlerts(other.user.id, 2);

    const first = await page(user, '?limit=2');
    expect(first.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(first.unreadCount).toBe(3);
    expect(first.items[0]).toMatchObject({
      type: 'favorite.price_drop',
      readAt: null,
      data: { listingTitle: 'Phone 2', pricePaise: 1_200_000 },
    });
    const second = await page(user, `?limit=2&cursor=${String(first.nextCursor)}`);
    expect(second.items.map((item) => item.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
  });

  it('leaves out alerts older than 90 days and alerts with invalid data', async () => {
    const user = await harness.signIn();
    await insertAlerts(user.user.id, 1, 91);
    await harness.db.primary
      .insert(notifications)
      .values({ userId: user.user.id, type: 'saved_search.new_matches', data: { count: 'x' } });
    const result = await page(user);
    expect(result.items).toEqual([]);
  });

  it('marks given alerts read, or all; other users’ IDs change nothing', async () => {
    const user = await harness.signIn();
    const other = await harness.signIn();
    const ids = await insertAlerts(user.user.id, 3);
    const [othersId] = await insertAlerts(other.user.id, 1);

    expect((await markRead(user, { ids: [ids[0], othersId] })).statusCode).toBe(204);
    expect(await unread(user)).toBe(2);
    expect(await unread(other)).toBe(1);

    expect((await markRead(user, { all: true })).statusCode).toBe(204);
    expect(await unread(user)).toBe(0);
    const [row] = await harness.db.primary
      .select()
      .from(notifications)
      .where(eq(notifications.id, ids[2] ?? ''));
    expect(row?.readAt).not.toBeNull();

    expect((await markRead(user, {})).statusCode).toBe(400);
    expect((await markRead(user, { all: true, ids: [ids[0]] })).statusCode).toBe(400);
  });
});
