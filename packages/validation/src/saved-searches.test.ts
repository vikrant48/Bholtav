import { describe, expect, it } from 'vitest';
import { ValidationMessage } from './messages.js';
import {
  SAVED_SEARCH_NAME_MAX,
  savedSearchCreateSchema,
  savedSearchNameSchema,
  savedSearchParamsOf,
  savedSearchSchema,
  savedSearchUpdateSchema,
} from './saved-searches.js';
import { listingSearchQuerySchema } from './search.js';

describe('savedSearchNameSchema', () => {
  it('trims and limits the name', () => {
    expect(savedSearchNameSchema.parse('  Phones in Pune ')).toBe('Phones in Pune');
    expect(savedSearchNameSchema.parse('क'.repeat(SAVED_SEARCH_NAME_MAX))).toHaveLength(
      SAVED_SEARCH_NAME_MAX,
    );
  });

  it('reports a missing or too long name', () => {
    expect(savedSearchNameSchema.safeParse('   ').error?.issues[0]?.message).toBe(
      ValidationMessage.SavedSearchNameRequired,
    );
    expect(savedSearchNameSchema.safeParse(undefined).error?.issues[0]?.message).toBe(
      ValidationMessage.SavedSearchNameRequired,
    );
    expect(
      savedSearchNameSchema.safeParse('x'.repeat(SAVED_SEARCH_NAME_MAX + 1)).error?.issues[0]
        ?.message,
    ).toBe(ValidationMessage.SavedSearchNameTooLong);
  });
});

describe('savedSearchCreateSchema', () => {
  it('turns alerts on by default', () => {
    expect(
      savedSearchCreateSchema.parse({ name: 'Sofas', params: { q: 'sofa', sort: 'relevance' } }),
    ).toEqual({ name: 'Sofas', params: { q: 'sofa', sort: 'relevance' }, alertsEnabled: true });
  });

  it('refuses unknown fields and non-string params', () => {
    expect(
      savedSearchCreateSchema.safeParse({ name: 'Sofas', params: {}, userId: 'x' }).success,
    ).toBe(false);
    expect(savedSearchCreateSchema.safeParse({ name: 'Sofas', params: { q: 1 } }).success).toBe(
      false,
    );
    const tooMany = Object.fromEntries(
      Array.from({ length: 51 }, (_, i) => [`attr.k${String(i)}`, 'x']),
    );
    expect(savedSearchCreateSchema.safeParse({ name: 'Sofas', params: tooMany }).success).toBe(
      false,
    );
  });
});

describe('savedSearchUpdateSchema', () => {
  it('needs at least one field', () => {
    expect(savedSearchUpdateSchema.safeParse({}).success).toBe(false);
    expect(savedSearchUpdateSchema.parse({ alertsEnabled: false })).toEqual({
      alertsEnabled: false,
    });
    expect(savedSearchUpdateSchema.parse({ name: ' New ' })).toEqual({ name: 'New' });
  });
});

describe('savedSearchSchema', () => {
  it('caps the new match count', () => {
    const search = {
      id: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70',
      name: 'Sofas',
      params: { q: 'sofa' },
      alertsEnabled: true,
      newMatchCount: 99,
      createdAt: '2026-12-20T10:00:00.000Z',
    };
    expect(savedSearchSchema.parse(search)).toEqual(search);
    expect(savedSearchSchema.safeParse({ ...search, newMatchCount: 100 }).success).toBe(false);
  });
});

describe('savedSearchParamsOf', () => {
  it('keeps the filters and sort, drops cursor and limit', () => {
    const query = listingSearchQuerySchema.parse({
      q: ' sofa ',
      category: 'furniture',
      condition: 'good,new',
      cursor: 'abc',
      limit: '10',
      'attr.material': 'wood',
    });
    expect(savedSearchParamsOf(query)).toEqual({
      q: 'sofa',
      category: 'furniture',
      condition: 'good,new',
      sort: 'relevance',
      'attr.material': 'wood',
    });
  });

  it('gives the same parameters for the same search written differently', () => {
    const a = listingSearchQuerySchema.parse({ q: 'sofa', condition: ['new', 'good'] });
    const b = listingSearchQuerySchema.parse({ condition: 'new,good', q: '  sofa' });
    expect(savedSearchParamsOf(a)).toEqual(savedSearchParamsOf(b));
  });
});
