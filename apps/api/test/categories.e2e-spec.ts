// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  categories,
  CATEGORY_TREE,
  createDatabase,
  type Database,
  eq,
  seedCategories,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { CategoryDetail, CategoryList } from '@bholtav/validation';
import { createApp } from '../src/app.factory.js';
import { CategoriesCache } from '../src/categories/categories.cache.js';
import { testEnv } from './support/test-env.js';

let database: TestDatabase;
let db: Database;
let app: NestFastifyApplication;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-api-categories-test' });
  await seedCategories(db.primary);
  app = await createApp(testEnv({ DATABASE_URL: database.url, SWAGGER_ENABLED: 'true' }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await db.close();
  await database.drop();
});

describe('/v1/categories', () => {
  it('lists the tree publicly, in order, with cache headers', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/categories' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('max-age=300');
    const body = response.json<CategoryList>();
    expect(body.items.map((item) => item.slug)).toEqual(
      CATEGORY_TREE.map((category) => category.slug),
    );
    const mobiles = body.items[0];
    expect(mobiles?.isLeaf).toBe(false);
    expect(mobiles?.children.map((child) => child.slug)).toEqual(
      CATEGORY_TREE[0]?.children.map((child) => child.slug),
    );
    expect(mobiles?.children.every((child) => child.isLeaf)).toBe(true);
    expect(mobiles?.name.hi).toMatch(/[\u0900-\u097F]/);
    expect(JSON.stringify(body)).not.toContain('attributes');
  });

  it('returns one category by slug or ID with its merged attribute schema', async () => {
    const bySlug = await app.inject({ method: 'GET', url: '/v1/categories/mobile-phones' });
    expect(bySlug.statusCode).toBe(200);
    const detail = bySlug.json<CategoryDetail>();
    expect(detail.parent?.slug).toBe('mobiles');
    expect(detail.attributes.map((field) => field.key)).toContain('brand');

    const byId = await app.inject({ method: 'GET', url: `/v1/categories/${detail.id}` });
    expect(byId.json<CategoryDetail>().slug).toBe('mobile-phones');
  });

  it('answers 404 for unknown and 400 for malformed references', async () => {
    const missing = await app.inject({ method: 'GET', url: '/v1/categories/no-such-category' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<{ message: string }>().message).toBe('category.not_found');
    const malformed = await app.inject({ method: 'GET', url: '/v1/categories/Not%20A%20Slug' });
    expect(malformed.statusCode).toBe(400);
  });

  it('serves from the Redis cache until it is invalidated', async () => {
    await app.get(CategoriesCache).invalidate();
    await app.inject({ method: 'GET', url: '/v1/categories' }); // fills the cache
    await db.primary
      .update(categories)
      .set({ isActive: false })
      .where(eq(categories.slug, 'tablets'));

    const cached = await app.inject({ method: 'GET', url: '/v1/categories/tablets' });
    expect(cached.statusCode).toBe(200);

    await app.get(CategoriesCache).invalidate();
    const fresh = await app.inject({ method: 'GET', url: '/v1/categories/tablets' });
    expect(fresh.statusCode).toBe(404);

    await db.primary
      .update(categories)
      .set({ isActive: true })
      .where(eq(categories.slug, 'tablets'));
    await app.get(CategoriesCache).invalidate();
  });

  it('is documented in Swagger', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs/openapi.json' });
    expect(response.statusCode).toBe(200);
    const paths = Object.keys(response.json<{ paths: Record<string, unknown> }>().paths);
    expect(paths).toEqual(expect.arrayContaining(['/v1/categories', '/v1/categories/{ref}']));
  });
});
