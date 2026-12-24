// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import { eq, outboxEvents, profiles } from '@bholtav/db';
import type { AuthSession, Order, PublicProfile, Review, ReviewsPage } from '@bholtav/validation';
import type { LightMyRequestResponse } from 'fastify';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('reviews-test', '83800');

beforeAll(async () => {
  await harness.start();
});

afterAll(async () => {
  await harness.stop();
});

function post(
  session: AuthSession,
  url: string,
  payload?: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<LightMyRequestResponse> {
  return harness.app.inject({
    method: 'POST',
    url,
    headers: { ...authHeader(session), 'idempotency-key': key },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function ok<T>(
  response: LightMyRequestResponse | Promise<LightMyRequestResponse>,
  status = 200,
): Promise<T> {
  const answer = await response;
  expect(answer.statusCode, answer.body).toBe(status);
  return answer.json<T>();
}

function getOrder(session: AuthSession, id: string): Promise<Order> {
  return ok<Order>(
    harness.app.inject({ method: 'GET', url: `/v1/orders/${id}`, headers: authHeader(session) }),
  );
}

/** Public reads: no access token. */
function publicGet<T>(url: string): Promise<T> {
  return ok<T>(harness.app.inject({ method: 'GET', url }));
}

function expectError(response: LightMyRequestResponse, status: number, code: string): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ message: code });
}

async function withProfile(name: string): Promise<AuthSession> {
  const session = await harness.signIn();
  await harness.db.primary
    .insert(profiles)
    .values({ userId: session.user.id, displayName: name, defaultLocality: 'Andheri, Mumbai' });
  return session;
}

/** A meet-in-person order both members marked completed (the Step 17 flow). */
async function completedOrder(): Promise<{
  seller: AuthSession;
  buyer: AuthSession;
  order: Order;
}> {
  const seller = await withProfile('Ravi Seller');
  const buyer = await withProfile('Asha Buyer');
  const listing = await harness.listing(seller.user.id);
  const created = await ok<Order>(
    post(buyer, '/v1/orders', { listingId: listing.id, method: 'meet_in_person' }),
    201,
  );
  await ok<Order>(post(seller, `/v1/orders/${created.id}/mark-completed`));
  const order = await ok<Order>(post(buyer, `/v1/orders/${created.id}/mark-completed`));
  expect(order.status).toBe('completed');
  return { seller, buyer, order };
}

describe('reviews (double-blind) and public profiles', () => {
  it('hides the first review until the other side rates, then shows both on the profiles', async () => {
    const { seller, buyer, order } = await completedOrder();
    const before = await getOrder(buyer, order.id);
    expect(before.allowedActions).toContain('review');
    expect(before.review).toMatchObject({ canReview: true, mine: null, theirs: null });
    expect(before.review.deadline).not.toBeNull();

    const key = randomUUID();
    const mine = await ok<Review>(
      post(buyer, `/v1/orders/${order.id}/review`, { rating: 5, comment: 'Honest seller' }, key),
      201,
    );
    expect(mine).toMatchObject({
      rating: 5,
      comment: 'Honest seller',
      reviewerRole: 'buyer',
      reviewer: { id: buyer.user.id, displayName: 'Asha Buyer' },
    });
    // A retry with the same key gets the same review.
    const replay = await ok<Review>(
      post(buyer, `/v1/orders/${order.id}/review`, { rating: 5, comment: 'Honest seller' }, key),
      201,
    );
    expect(replay.id).toBe(mine.id);

    // Hidden: the author sees it, the seller and the public do not.
    const buyerView = await getOrder(buyer, order.id);
    expect(buyerView.allowedActions).not.toContain('review');
    expect(buyerView.review).toMatchObject({ canReview: false, waitingForOther: true });
    expect(buyerView.review.mine?.id).toBe(mine.id);
    const sellerView = await getOrder(seller, order.id);
    expect(sellerView.review).toMatchObject({ canReview: true, theirs: null });
    expect(
      (await publicGet<ReviewsPage>(`/v1/users/${seller.user.id}/reviews`)).items,
    ).toHaveLength(0);

    // Once per order; comments are public, so no contact details.
    expectError(
      await post(buyer, `/v1/orders/${order.id}/review`, { rating: 4 }),
      409,
      'review.already_reviewed',
    );
    expectError(
      await post(seller, `/v1/orders/${order.id}/review`, {
        rating: 4,
        comment: 'Pay me at asha@okhdfcbank next time',
      }),
      400,
      'review.contact_details_blocked',
    );

    await ok<Review>(post(seller, `/v1/orders/${order.id}/review`, { rating: 4 }), 201);
    const revealed = await getOrder(buyer, order.id);
    expect(revealed.review).toMatchObject({ waitingForOther: false });
    expect(revealed.review.theirs).toMatchObject({ rating: 4, reviewerRole: 'seller' });

    const sellerReviews = await publicGet<ReviewsPage>(`/v1/users/${seller.user.id}/reviews`);
    expect(sellerReviews.items.map((review) => review.id)).toEqual([mine.id]);
    const buyerReviews = await publicGet<ReviewsPage>(`/v1/users/${buyer.user.id}/reviews`);
    expect(buyerReviews.items.map((review) => review.rating)).toEqual([4]);

    const events = await harness.db.primary
      .select({ type: outboxEvents.eventType })
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateType, 'review'));
    expect(events.map((event) => event.type).sort()).toEqual([
      'review.created',
      'review.created',
      'review.revealed',
      'review.revealed',
    ]);
  });

  it('shows a public profile without contact details or a location', async () => {
    const seller = await withProfile('Meena Seller');
    await harness.listing(seller.user.id);
    const profile = await publicGet<PublicProfile>(`/v1/users/${seller.user.id}/profile`);

    expect(Object.keys(profile).sort()).toEqual([
      'activeListingsCount',
      'avatarUrl',
      'city',
      'displayName',
      'id',
      'memberSince',
      'trust',
    ]);
    expect(profile).toMatchObject({
      displayName: 'Meena Seller',
      city: 'Andheri, Mumbai',
      activeListingsCount: 1,
      // Not scored by the worker yet: new, with the verified phone badge.
      trust: { score: null, isNew: true, badges: ['new', 'phone_verified'] },
    });
    expect(profile.memberSince).toMatch(/^\d{4}-\d{2}-01$/);
    const json = JSON.stringify(profile);
    expect(json).not.toContain('+91');
    expect(json).not.toContain('83800');
    expect(json).not.toContain('19.13');
    expect(json).not.toContain('72.82');
    expect(json).not.toContain('@');

    expectError(
      await harness.app.inject({ method: 'GET', url: `/v1/users/${randomUUID()}/profile` }),
      404,
      'user.not_found',
    );
  });
});
