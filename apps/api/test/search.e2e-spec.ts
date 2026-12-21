// Integration test: needs the PostgreSQL, Redis and OpenSearch (with analysis-icu) from
// docker-compose.yml. The index is filled directly here; the worker's indexing is tested there.
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { categories, createDatabase, type Database } from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  createSearchClient,
  ensureListingsAlias,
  type ListingIndexSource,
  listingsAlias,
  type SearchClient,
  toListingSearchDocument,
} from '@bholtav/search';
import {
  attributeSchemaSchema,
  type AuthSession,
  type HomeFeed,
  type ListingSearchResult,
  type SitemapListingsPage,
  sitemapShardOf,
  type SitemapShards,
  type ValidationErrorResponse,
  ValidationMessage,
} from '@bholtav/validation';
import { configureApp, createFastifyAdapter } from '../src/app.factory.js';
import { AppModule } from '../src/app.module.js';
import { SMS_PROVIDER } from '../src/auth/sms/sms-provider.js';
import type { Env } from '../src/config/env.js';
import { RecordingSmsProvider } from './support/recording-sms-provider.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let app: NestFastifyApplication;
let env: Env;
let client: SearchClient;
let parentId: string;
let mobilesId: string;
let tabletsId: string;
let furnitureId: string;
const sms = new RecordingSmsProvider();

const ANDHERI = { lat: 19.12, lng: 72.84 };
const BANDRA = { lat: 19.06, lng: 72.84 };
const PUNE = { lat: 18.52, lng: 73.86 };
const DAY_MS = 24 * 3600_000;
const now = Date.now();

const ids = {
  phoneNear: randomUUID(),
  phoneFar: randomUUID(),
  phoneOld: randomUUID(),
  tablet: randomUUID(),
  sofa: randomUUID(),
  mine: randomUUID(),
};
let me: AuthSession;

function source(overrides: Partial<ListingIndexSource> & { id: string }): ListingIndexSource {
  return {
    sellerId: randomUUID(),
    status: 'active',
    sellerStatus: 'active',
    sellerMemberSince: new Date(now - 400 * DAY_MS),
    sellerTrustScore: null,
    sellerVerified: true,
    categoryId: mobilesId,
    categoryParentId: parentId,
    categoryFields: [],
    title: 'Samsung Galaxy mobile',
    description: 'Good phone, used for a year, with box and charger.',
    condition: 'good',
    purchaseYear: null,
    details: {},
    pricePaise: 1_500_000,
    openToOffers: true,
    approxLocation: ANDHERI,
    locality: 'Andheri',
    coverPhoto: null,
    photoCount: 3,
    hasVideo: true,
    createdAt: new Date(now - DAY_MS),
    publishedAt: new Date(now - DAY_MS),
    expiresAt: new Date(now + 29 * DAY_MS),
    updatedAt: new Date(now - DAY_MS),
    ...overrides,
  };
}

const [brandField, ramField] = attributeSchemaSchema.parse([
  {
    key: 'brand',
    type: 'select',
    label: { en: 'Brand', hi: 'ब्रांड' },
    required: true,
    filterable: true,
    options: [
      { value: 'samsung', label: { en: 'Samsung', hi: 'सैमसंग' } },
      { value: 'apple', label: { en: 'Apple' } },
    ],
  },
  { key: 'ramGb', type: 'integer', label: { en: 'RAM (GB)' }, required: true, filterable: true },
]);
if (brandField === undefined || ramField === undefined) throw new Error('no fields');

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-api-search-test' });
  // Cache every search at once, so the cache path is exercised.
  env = testEnv({ DATABASE_URL: database.url, SEARCH_CACHE_MIN_HITS: '1' });
  client = createSearchClient({ url: env.OPENSEARCH_URL });

  const [parent] = await db.primary
    .insert(categories)
    .values({
      slug: 'search-electronics',
      name: { en: 'Electronics' },
      attributeSchema: [brandField],
    })
    .returning();
  if (parent === undefined) throw new Error('no category');
  parentId = parent.id;
  const children = await db.primary
    .insert(categories)
    .values([
      { slug: 'search-mobiles', name: { en: 'Mobiles' }, parentId, attributeSchema: [ramField] },
      { slug: 'search-tablets', name: { en: 'Tablets' }, parentId, attributeSchema: [] },
    ])
    .returning();
  mobilesId = children.find((row) => row.slug === 'search-mobiles')?.id ?? '';
  tabletsId = children.find((row) => row.slug === 'search-tablets')?.id ?? '';
  const [furniture] = await db.primary
    .insert(categories)
    .values({ slug: 'search-furniture', name: { en: 'Furniture' }, attributeSchema: [] })
    .returning();
  furnitureId = furniture?.id ?? '';

  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(SMS_PROVIDER)
    .useValue(sms)
    .compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(), {
    rawBody: true,
  });
  await configureApp(app, env);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const phone = '+918300000001';
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
  me = (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      payload: {
        phone,
        code: sms.lastCode(phone),
        device: { installationId: 'search-test-1', platform: 'android' },
      },
    })
  ).json<AuthSession>();

  const fields = [brandField, ramField];
  const sources = [
    source({
      id: ids.phoneNear,
      categoryFields: fields,
      details: { brand: 'samsung', ramGb: 8 },
      pricePaise: 1_200_000,
    }),
    source({
      id: ids.phoneFar,
      title: 'iPhone 13 mobile phone',
      categoryFields: fields,
      details: { brand: 'apple', ramGb: 4 },
      approxLocation: PUNE,
      locality: 'Kothrud',
      pricePaise: 3_000_000,
      condition: 'like_new',
      sellerVerified: false,
    }),
    source({
      id: ids.phoneOld,
      title: 'Old Samsung phone',
      categoryFields: fields,
      details: { brand: 'samsung', ramGb: 2 },
      approxLocation: BANDRA,
      pricePaise: 300_000,
      condition: 'fair',
      publishedAt: new Date(now - 20 * DAY_MS),
      updatedAt: new Date(now - 20 * DAY_MS),
    }),
    source({
      id: ids.tablet,
      title: 'Samsung tablet',
      categoryId: tabletsId,
      approxLocation: BANDRA,
      pricePaise: 900_000,
    }),
    source({
      id: ids.sofa,
      title: 'पुराना सोफा',
      description: 'तीन सीट वाला सोफा, अच्छी हालत में।',
      categoryId: furnitureId,
      categoryParentId: null,
      approxLocation: BANDRA,
      pricePaise: 800_000,
    }),
    source({ id: ids.mine, title: 'My own mobile', sellerId: me.user.id }),
  ];
  await ensureListingsAlias(client, env.OPENSEARCH_INDEX_PREFIX);
  const index = listingsAlias(env.OPENSEARCH_INDEX_PREFIX);
  await client.bulk({
    refresh: true,
    require_alias: true,
    body: sources.flatMap((item) => [
      { index: { _index: index, _id: item.id } },
      toListingSearchDocument(item) ?? {},
    ]),
  });
});

afterAll(async () => {
  await app.close();
  await client.indices.delete({
    index: `${env.OPENSEARCH_INDEX_PREFIX}-*`,
    ignore_unavailable: true,
    allow_no_indices: true,
  });
  await client.close();
  await db.close();
  await database.drop();
});

async function search(query: string): Promise<ListingSearchResult> {
  const response = await app.inject({ method: 'GET', url: `/v1/search/listings?${query}` });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<ListingSearchResult>();
}

const idsOf = (result: { items: { id: string }[] }) => result.items.map((item) => item.id);

describe('GET /v1/search/listings', () => {
  it('finds listings by text in Hindi and English', async () => {
    expect(idsOf(await search(`q=${encodeURIComponent('मोबाइल')}`))).toEqual(
      expect.arrayContaining([ids.phoneNear, ids.phoneFar]),
    );
    expect(idsOf(await search('q=sofa'))).toEqual([ids.sofa]);
    expect(idsOf(await search(`q=${encodeURIComponent('सैमसंग')}`))).toContain(ids.phoneNear);
  });

  it('filters by category (with sub-categories), fields, price, condition and verification', async () => {
    const electronics = await search('category=search-electronics');
    expect(idsOf(electronics)).not.toContain(ids.sofa);
    expect(idsOf(electronics)).toContain(ids.tablet);

    expect(
      idsOf(await search('category=search-mobiles&attr.brand=samsung&attr.ramGb.min=4')),
    ).toEqual([ids.phoneNear]);
    expect(idsOf(await search('priceMax=500000'))).toEqual([ids.phoneOld]);
    expect(idsOf(await search('condition=like_new,fair&sort=price_asc'))).toEqual([
      ids.phoneOld,
      ids.phoneFar,
    ]);
    expect(idsOf(await search('category=search-mobiles&verified=true'))).not.toContain(
      ids.phoneFar,
    );
    expect(idsOf(await search('postedWithin=7d'))).not.toContain(ids.phoneOld);
  });

  it('searches by distance, sorts nearest first and reports the distance', async () => {
    const result = await search(
      `lat=${String(BANDRA.lat)}&lng=${String(BANDRA.lng)}&radiusKm=20&sort=nearest&category=search-mobiles`,
    );
    expect(idsOf(result)[0]).toBe(ids.phoneOld);
    expect(idsOf(result).slice(1).sort()).toEqual([ids.phoneNear, ids.mine].sort());
    expect(result.items[0]?.distanceKm).toBe(0);
    expect(result.items[1]?.distanceKm).toBeCloseTo(6.7, 0);
    expect(idsOf(result)).not.toContain(ids.phoneFar);
  });

  it("counts facets without each facet's own filter", async () => {
    const result = await search('category=search-mobiles&attr.brand=samsung&condition=good');
    const facets = result.facets;
    expect(facets).not.toBeNull();
    // Brand counts keep the other filters (condition=good: the Apple phone is like new).
    const brand = facets?.attributes.find((facet) => facet.key === 'brand');
    expect(brand).toEqual({
      kind: 'choice',
      key: 'brand',
      values: [{ value: 'samsung', count: 1 }],
    });
    // Condition counts ignore the condition filter, but keep brand=samsung.
    const conditions = facets?.conditions ?? [];
    expect(conditions.map((entry) => entry.value).sort()).toEqual(['fair', 'good']);
    expect(facets?.attributes.find((facet) => facet.key === 'ramGb')).toMatchObject({
      kind: 'range',
    });
    const electronics = await search('category=search-electronics');
    expect(electronics.facets?.categories.map((entry) => entry.id).sort()).toEqual(
      [mobilesId, tabletsId].sort(),
    );
    expect(electronics.total.exact).toBe(true);
  });

  it('pages with a cursor without repeats, and refuses a cursor for another sort', async () => {
    const first = await search('limit=2&sort=price_desc');
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const seen = new Set(idsOf(first));
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page = await search(`limit=2&sort=price_desc&cursor=${cursor}`);
      expect(page.facets).toBeNull();
      for (const id of idsOf(page)) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      cursor = page.nextCursor;
    }
    expect(seen.size).toBe(6);

    const wrong = await app.inject({
      method: 'GET',
      url: `/v1/search/listings?sort=newest&cursor=${first.nextCursor ?? ''}`,
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<ValidationErrorResponse>().issues).toEqual([
      { path: ['cursor'], message: ValidationMessage.CursorInvalid },
    ]);
  });

  it('rejects unknown categories and filters that the category does not have', async () => {
    const unknown = await app.inject({ method: 'GET', url: '/v1/search/listings?category=nope' });
    expect(unknown.statusCode).toBe(400);
    const badFilter = await app.inject({
      method: 'GET',
      url: '/v1/search/listings?category=search-furniture&attr.brand=samsung',
    });
    expect(badFilter.statusCode).toBe(400);
    expect(badFilter.json<ValidationErrorResponse>().issues).toEqual([
      { path: ['attr.brand'], message: ValidationMessage.SearchAttributeFilterInvalid },
    ]);
  });

  it('never returns private fields', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/search/listings' });
    expect(response.body).not.toMatch(/minPrice|sellerId|"location"|"phone"/);
    expect(response.headers['cache-control']).toContain('public');
  });
});

describe('GET /v1/feed/home', () => {
  it('builds near you, recommended and new for a position', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/v1/feed/home?lat=${String(BANDRA.lat)}&lng=${String(BANDRA.lng)}&limit=5`,
    });
    expect(response.statusCode).toBe(200);
    const feed = response.json<HomeFeed>();
    expect(feed.location).toEqual({ lat: 19.06, lng: 72.84, source: 'query' });
    expect(feed.sections.map((section) => section.id)).toEqual(['near_you', 'recommended', 'new']);
    const near = feed.sections[0]?.items ?? [];
    expect(near.map((item) => item.id)).not.toContain(ids.phoneFar);
    expect(near[0]?.distanceKm).toBe(0);
    expect(feed.sections[1]?.items[0]?.id).not.toBe(ids.phoneFar);
  });

  it('leaves out "near you" without a position, and the caller\'s own listings', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/feed/home',
      headers: { authorization: `Bearer ${me.accessToken}` },
    });
    expect(response.statusCode).toBe(200);
    const feed = response.json<HomeFeed>();
    expect(feed.location).toBeNull();
    expect(feed.sections.map((section) => section.id)).toEqual(['recommended', 'new']);
    for (const section of feed.sections) {
      expect(section.items.map((item) => item.id)).not.toContain(ids.mine);
    }
    const anonymous = (await app.inject({ method: 'GET', url: '/v1/feed/home' })).json<HomeFeed>();
    expect(anonymous.sections[1]?.items.map((item) => item.id)).toContain(ids.mine);
  });
});

describe('GET /v1/seo/sitemap/listings', () => {
  it('lists the shards and the listings of one shard', async () => {
    const shardsResponse = await app.inject({ method: 'GET', url: '/v1/seo/sitemap/listings' });
    expect(shardsResponse.statusCode).toBe(200);
    expect(shardsResponse.headers['cache-control']).toContain('public');
    const { shards } = shardsResponse.json<SitemapShards>();
    const allIds = Object.values(ids);
    expect(shards.reduce((sum, shard) => sum + shard.count, 0)).toBe(allIds.length);

    const shard = sitemapShardOf(ids.sofa);
    const pageResponse = await app.inject({
      method: 'GET',
      url: `/v1/seo/sitemap/listings/${String(shard)}`,
    });
    expect(pageResponse.statusCode).toBe(200);
    const page = pageResponse.json<SitemapListingsPage>();
    expect(page.items.map((item) => item.id)).toEqual(
      allIds.filter((id) => sitemapShardOf(id) === shard).sort(),
    );
    expect(page.items.find((item) => item.id === ids.sofa)?.title).toBe('पुराना सोफा');
    expect(page.nextCursor).toBeNull();
    expect(pageResponse.body).not.toMatch(/minPrice|sellerId|"location"|"phone"/);
  });

  it('rejects a shard outside 0–255', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/seo/sitemap/listings/256' });
    expect(response.statusCode).toBe(400);
  });
});
