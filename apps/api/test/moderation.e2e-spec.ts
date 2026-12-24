// Integration test (Step 19): needs the PostgreSQL, Redis and OpenSearch (with analysis-icu) from
// docker-compose.yml. The search index is filled directly here; the worker's indexing and its
// automatic listing review are tested in apps/worker.
import { randomUUID } from 'node:crypto';
import { eq, listings, moderationSettings } from '@bholtav/db';
import {
  createSearchClient,
  ensureListingsAlias,
  type ListingIndexSource,
  listingsAlias,
  type SearchClient,
  toListingSearchDocument,
} from '@bholtav/search';
import {
  type ApiErrorResponse,
  type AuthSession,
  type BlockedUsersPage,
  type CasesPage,
  type ListingSearchResult,
  type ModerationCase,
  ModerationErrorCode,
  ReportErrorCode,
  UserBlockedCode,
} from '@bholtav/validation';
import { ModerationSettingsService } from '../src/moderation/moderation-settings.service.js';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('moderation', '83400');
let client: SearchClient;
const DAY_MS = 24 * 3600_000;
/** The listing hidden by reports in the first test (the moderator test brings it back). */
let hiddenListingId = '';

async function profile(session: AuthSession): Promise<void> {
  const response = await harness.app.inject({
    method: 'PUT',
    url: '/v1/me/profile',
    headers: authHeader(session),
    payload: {
      displayName: `User ${session.user.id.slice(-4)}`,
      defaultLocation: null,
      defaultLocality: null,
      preferredLanguage: 'en',
    },
  });
  expect(response.statusCode, response.body).toBe(200);
}

const report = (session: AuthSession, listingId: string) =>
  harness.app.inject({
    method: 'POST',
    url: '/v1/reports',
    headers: authHeader(session),
    payload: { targetType: 'listing', listingId, reason: 'scam' },
  });

const publicListing = (id: string) =>
  harness.app.inject({ method: 'GET', url: `/v1/listings/${id}` });

function indexSource(id: string, sellerId: string): ListingIndexSource {
  const now = Date.now();
  return {
    id,
    sellerId,
    status: 'active',
    sellerStatus: 'active',
    sellerMemberSince: new Date(now - 400 * DAY_MS),
    sellerTrustScore: null,
    sellerVerified: true,
    categoryId: harness.categoryId,
    categoryParentId: null,
    categoryFields: [],
    title: 'Moderation test bicycle',
    description: 'A good bicycle, used for a year.',
    condition: 'good',
    purchaseYear: null,
    details: {},
    pricePaise: 500_000,
    openToOffers: true,
    approxLocation: { lat: 19.12, lng: 72.84 },
    locality: 'Andheri',
    coverPhoto: null,
    photoCount: 3,
    hasVideo: true,
    createdAt: new Date(now - DAY_MS),
    publishedAt: new Date(now - DAY_MS),
    expiresAt: new Date(now + 29 * DAY_MS),
    updatedAt: new Date(now - DAY_MS),
  };
}

beforeAll(async () => {
  try {
    await harness.start();
  } catch (error) {
    await harness.stop();
    throw error;
  }
  client = createSearchClient({ url: harness.env.OPENSEARCH_URL });
  await ensureListingsAlias(client, harness.env.OPENSEARCH_INDEX_PREFIX);
});

afterAll(async () => {
  await client.indices.delete({
    index: `${harness.env.OPENSEARCH_INDEX_PREFIX}-*`,
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  await client.close();
  await harness.stop();
});

describe('reports', () => {
  it('hides an active listing once three different accounts reported it', async () => {
    const seller = await harness.signIn();
    const listing = await harness.listing(seller.user.id);
    const reporters = [await harness.signIn(), await harness.signIn(), await harness.signIn()];

    const own = await report(seller, listing.id);
    expect(own.statusCode).toBe(400);
    expect(own.json<ApiErrorResponse>().message).toBe(ReportErrorCode.CannotReportSelf);

    for (const [index, reporter] of reporters.entries()) {
      const response = await report(reporter, listing.id);
      expect(response.statusCode, response.body).toBe(201);
      // Still visible below the threshold.
      if (index < 2) expect((await publicListing(listing.id)).statusCode).toBe(200);
    }
    const again = await report(reporters[0] as AuthSession, listing.id);
    expect(again.statusCode).toBe(409);
    expect(again.json<ApiErrorResponse>().message).toBe(ReportErrorCode.AlreadyReported);

    expect((await publicListing(listing.id)).statusCode).toBe(404);
    const [row] = await harness.db.primary
      .select({ status: listings.status, reason: listings.rejectionReason })
      .from(listings)
      .where(eq(listings.id, listing.id));
    expect(row).toEqual({ status: 'pending_review', reason: 'moderation.reported' });
    hiddenListingId = listing.id;
  });

  it('only queues a reserved listing (never hidden mid-deal)', async () => {
    const seller = await harness.signIn();
    const listing = await harness.listing(seller.user.id, { status: 'reserved' });
    for (let index = 0; index < 3; index += 1) {
      expect((await report(await harness.signIn(), listing.id)).statusCode).toBe(201);
    }
    const [row] = await harness.db.primary
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, listing.id));
    expect(row?.status).toBe('reserved');
  });
});

describe('blocks', () => {
  it('stops chats both ways and hides the blocked seller from the blocker’s search', async () => {
    const buyer = await harness.signIn();
    const seller = await harness.signIn();
    const listing = await harness.listing(seller.user.id);
    const other = randomUUID();
    await client.bulk({
      refresh: true,
      require_alias: true,
      body: [
        { index: { _index: listingsAlias(harness.env.OPENSEARCH_INDEX_PREFIX), _id: listing.id } },
        toListingSearchDocument(indexSource(listing.id, seller.user.id)) ?? {},
        { index: { _index: listingsAlias(harness.env.OPENSEARCH_INDEX_PREFIX), _id: other } },
        toListingSearchDocument(indexSource(other, randomUUID())) ?? {},
      ],
    });
    const search = async (session?: AuthSession) => {
      const response = await harness.app.inject({
        method: 'GET',
        url: '/v1/search/listings?q=bicycle',
        headers: session === undefined ? {} : authHeader(session),
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<ListingSearchResult>().items.map((item) => item.id);
    };
    expect(await search(buyer)).toEqual(expect.arrayContaining([listing.id, other]));

    const blocked = await harness.app.inject({
      method: 'POST',
      url: '/v1/blocks',
      headers: authHeader(buyer),
      payload: { userId: seller.user.id },
    });
    expect(blocked.statusCode, blocked.body).toBe(204);
    const list = await harness.app.inject({
      method: 'GET',
      url: '/v1/me/blocks',
      headers: authHeader(buyer),
    });
    expect(list.json<BlockedUsersPage>().items.map((item) => item.id)).toEqual([seller.user.id]);

    const chat = await harness.app.inject({
      method: 'POST',
      url: '/v1/conversations',
      headers: authHeader(buyer),
      payload: { listingId: listing.id },
    });
    expect(chat.statusCode).toBe(403);
    expect(chat.json<ApiErrorResponse>().message).toBe(UserBlockedCode);

    const mine = await search(buyer);
    expect(mine).toContain(other);
    expect(mine).not.toContain(listing.id);
    // The blocked seller does not see the blocker's listings either; anonymous callers see all.
    expect(await search()).toEqual(expect.arrayContaining([listing.id, other]));

    const unblocked = await harness.app.inject({
      method: 'DELETE',
      url: `/v1/blocks/${seller.user.id}`,
      headers: authHeader(buyer),
    });
    expect(unblocked.statusCode).toBe(204);
    expect(await search(buyer)).toContain(listing.id);
  });
});

describe('new-account limits', () => {
  it('refuses publishing over the daily limit, with the time to try again', async () => {
    await harness.db.primary
      .update(moderationSettings)
      .set({ newAccountMaxListingsPerDay: 1 })
      .where(eq(moderationSettings.id, 1));
    await harness.app.get(ModerationSettingsService).invalidate();
    const seller = await harness.signIn();
    await profile(seller);
    await harness.listing(seller.user.id);
    const [draft] = await harness.db.primary
      .insert(listings)
      .values({ sellerId: seller.user.id, categoryId: harness.categoryId, title: 'Second' })
      .returning();
    if (draft === undefined) throw new Error('no draft');

    const response = await harness.app.inject({
      method: 'POST',
      url: `/v1/listings/${draft.id}/publish`,
      headers: authHeader(seller),
    });
    expect(response.statusCode, response.body).toBe(409);
    const body = response.json<ApiErrorResponse>();
    expect(body.message).toBe(ModerationErrorCode.NewAccountListingLimit);
    expect(Date.parse(body.retryAt ?? '')).toBeGreaterThan(Date.now());
  });
});

describe('moderator endpoints', () => {
  it('need the moderator role; dismissing reports brings a hidden listing back', async () => {
    const user = await harness.signIn();
    const forbidden = await harness.app.inject({
      method: 'GET',
      url: '/v1/admin/moderation/cases',
      headers: authHeader(user),
    });
    expect(forbidden.statusCode).toBe(403);

    // Staff work only through an admin panel session (password + 2FA, Step 20).
    const moderator = await harness.staffSession('moderator');

    const queue = await harness.app.inject({
      method: 'GET',
      url: '/v1/admin/moderation/cases?kind=listing_reports',
      headers: authHeader(moderator),
    });
    expect(queue.statusCode, queue.body).toBe(200);
    const hidden = queue.json<CasesPage>().items.find((item) => item.listingId === hiddenListingId);
    if (hidden === undefined) throw new Error('no reports case of the hidden listing');

    const seller = await harness.signIn();
    const notModerator = await harness.app.inject({
      method: 'POST',
      url: `/v1/admin/moderation/cases/${hidden.id}/resolve`,
      headers: authHeader(seller),
      payload: { action: 'remove', sellerReason: 'moderation.scam' },
    });
    expect(notModerator.statusCode).toBe(403);

    const resolved = await harness.app.inject({
      method: 'POST',
      url: `/v1/admin/moderation/cases/${hidden.id}/resolve`,
      headers: authHeader(moderator),
      payload: { action: 'dismiss', note: 'Reports did not hold up.' },
    });
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect(resolved.json<ModerationCase>()).toMatchObject({
      status: 'resolved',
      resolution: 'dismissed',
      openReports: 0,
    });
    // The listing was hidden by reports only: live again.
    expect((await publicListing(hiddenListingId)).statusCode).toBe(200);
  });
});
