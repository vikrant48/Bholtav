import { describe, expect, it } from 'vitest';
import { listingsIndexBody, LISTINGS_INDEX_VERSION } from './listings-index.js';
import {
  isCurrentSavedSearchesIndex,
  newSavedSearchesIndexName,
  SAVED_SEARCHES_INDEX_VERSION,
  savedSearchesAlias,
  savedSearchesIndexBody,
  savedSearchesIndexPattern,
} from './saved-searches-index.js';

interface Body {
  settings: Record<string, unknown>;
  mappings: { dynamic: string; properties: Record<string, { type?: string }> };
}

describe('saved-searches index', () => {
  it('names indices with both versions, matching the alias pattern', () => {
    const name = newSavedSearchesIndexName('bholtav', new Date('2026-12-21T10:11:12.345Z'));
    expect(name).toBe(
      `bholtav-saved-searches-v${String(SAVED_SEARCHES_INDEX_VERSION)}-l${String(LISTINGS_INDEX_VERSION)}-20261221101112`,
    );
    expect(savedSearchesAlias('bholtav')).toBe('bholtav-saved-searches');
    expect(name.startsWith(savedSearchesIndexPattern('bholtav').replace('*', ''))).toBe(true);
    // The listings pattern never matches saved-searches indices.
    expect(name.startsWith('bholtav-listings-v')).toBe(false);
  });

  it('tells whether an index was built with the current versions', () => {
    expect(isCurrentSavedSearchesIndex('bholtav', newSavedSearchesIndexName('bholtav'))).toBe(true);
    expect(
      isCurrentSavedSearchesIndex(
        'bholtav',
        `bholtav-saved-searches-v${String(SAVED_SEARCHES_INDEX_VERSION)}-l${String(LISTINGS_INDEX_VERSION - 1)}-20261221101112`,
      ),
    ).toBe(false);
    expect(isCurrentSavedSearchesIndex('other', newSavedSearchesIndexName('bholtav'))).toBe(false);
  });

  it('has the listing fields and analysis, plus the percolator query and its owner', () => {
    const body = savedSearchesIndexBody() as unknown as Body;
    const listings = listingsIndexBody() as unknown as Body;
    expect(body.settings).toEqual(listings.settings);
    expect(body.mappings.dynamic).toBe('strict');
    expect(body.mappings.properties).toEqual({
      ...listings.mappings.properties,
      query: { type: 'percolator' },
      savedSearchId: { type: 'keyword' },
      userId: { type: 'keyword' },
    });
  });

  it('does not share mutable mapping objects with the listings index', () => {
    const body = savedSearchesIndexBody() as unknown as Body;
    const title = body.mappings.properties['title'] as { analyzer?: string };
    title.analyzer = 'changed';
    const again = listingsIndexBody() as unknown as Body;
    expect((again.mappings.properties['title'] as { analyzer?: string }).analyzer).toBe(
      'bholtav_index',
    );
  });
});
