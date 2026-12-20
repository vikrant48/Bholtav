import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CategoriesCache } from './categories.cache.js';
import type { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';
import type { CategoryRecord } from './category-catalog.js';

const label = (en: string) => ({ en, hi: en });
const PHONES = '00000000-0000-7000-8000-000000000010';
const RECORDS: CategoryRecord[] = [
  {
    id: '00000000-0000-7000-8000-000000000001',
    parentId: null,
    slug: 'mobiles',
    name: label('Mobiles'),
    icon: 'smartphone',
    sortOrder: 10,
    attributes: [],
  },
  {
    id: PHONES,
    parentId: '00000000-0000-7000-8000-000000000001',
    slug: 'mobile-phones',
    name: label('Mobile phones'),
    icon: 'smartphone',
    sortOrder: 10,
    attributes: [
      {
        key: 'brand',
        label: label('Brand'),
        type: 'select',
        required: true,
        filterable: true,
        options: [
          { value: 'apple', label: label('Apple') },
          { value: 'other', label: label('Other') },
        ],
      },
      {
        key: 'purchaseYearOfBox',
        label: label('Box year'),
        type: 'year',
        min: 2010,
        required: false,
        filterable: false,
      },
    ],
  },
];

/** In-memory stand-in for the few Redis commands the cache uses. */
class FakeRedis {
  readonly store = new Map<string, string>();
  failing = false;
  get(key: string) {
    return this.failing
      ? Promise.reject(new Error('down'))
      : Promise.resolve(this.store.get(key) ?? null);
  }
  set(key: string, value: string) {
    if (this.failing) return Promise.reject(new Error('down'));
    this.store.set(key, value);
    return Promise.resolve('OK');
  }
  del(key: string) {
    this.store.delete(key);
    return Promise.resolve(1);
  }
}

function setup() {
  const redis = new FakeRedis();
  let reads = 0;
  const repository = {
    findActive: () => {
      reads += 1;
      return Promise.resolve(RECORDS);
    },
  } as unknown as CategoriesRepository;
  const cache = new CategoriesCache(redis as unknown as Redis);
  return { service: new CategoriesService(repository, cache), cache, redis, reads: () => reads };
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('CategoriesService', () => {
  it('reads the database once and then serves from Redis', async () => {
    const { service, reads, redis } = setup();
    await Promise.all([service.list(), service.list(), service.get('mobiles')]);
    expect(reads()).toBe(1);
    expect(redis.store.size).toBe(1);
    expect((await service.list()).items[0]?.children[0]?.slug).toBe('mobile-phones');
    expect(reads()).toBe(1);
  });

  it('falls back to the database when Redis fails or holds garbage', async () => {
    const { service, redis, reads, cache } = setup();
    redis.failing = true;
    expect((await service.get('mobile-phones')).attributes).toHaveLength(2);
    redis.failing = false;
    redis.store.set('categories:v1:active', '{not json');
    await service.list();
    expect(reads()).toBe(2);
    await cache.invalidate();
    expect(redis.store.size).toBe(0);
  });

  it('answers 404 for an unknown category', async () => {
    const { service } = setup();
    const error = await errorOf(service.get('nothing'));
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toBe('category.not_found');
  });

  describe('validateListingDetails', () => {
    const now = new Date('2026-12-20T00:00:00Z');

    it('returns the cleaned details', async () => {
      const { service } = setup();
      const result = await service.validateListingDetails(PHONES, { brand: 'apple' }, now);
      expect(result.details).toEqual({ brand: 'apple' });
      expect(result.category.slug).toBe('mobile-phones');
    });

    it('rejects unknown categories, slugs and categories with sub-categories', async () => {
      const { service } = setup();
      for (const ref of ['00000000-0000-7000-8000-000000000999', 'mobile-phones']) {
        const error = await errorOf(service.validateListingDetails(ref, {}, now));
        expect((error as BadRequestException).message).toBe('category.not_found');
      }
      const error = await errorOf(
        service.validateListingDetails('00000000-0000-7000-8000-000000000001', {}, now),
      );
      expect((error as BadRequestException).message).toBe('category.not_selectable');
    });

    it('reports each bad field under details', async () => {
      const { service } = setup();
      const error = await errorOf(
        service.validateListingDetails(PHONES, { purchaseYearOfBox: 2030, ram: 4 }, now),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        statusCode: 400,
        issues: expect.arrayContaining([
          { path: ['details', 'brand'], message: 'validation.attribute.required' },
          { path: ['details', 'purchaseYearOfBox'], message: 'validation.attribute.too_large' },
          { path: ['details', 'ram'], message: 'validation.attribute.unknown' },
        ]) as unknown,
      });
    });
  });
});
