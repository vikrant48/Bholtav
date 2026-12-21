import { describe, expect, it } from 'vitest';
import {
  listingsAlias,
  listingsIndexBody,
  listingsIndexPattern,
  newListingsIndexName,
} from './listings-index.js';
import { SEARCH_SYNONYMS } from './synonyms.js';

interface Body {
  settings: {
    analysis: { analyzer: Record<string, { filter?: string[] }>; filter: Record<string, unknown> };
  };
  mappings: { dynamic: string; properties: Record<string, { type?: string }> };
}

describe('listings index', () => {
  it('names indices under the prefix, matching the alias pattern', () => {
    const name = newListingsIndexName('bholtav', new Date('2026-12-20T10:11:12.345Z'));
    expect(name).toBe('bholtav-listings-v3-20261220101112');
    expect(listingsAlias('bholtav')).toBe('bholtav-listings');
    expect(name.startsWith(listingsIndexPattern('bholtav').replace('*', ''))).toBe(true);
  });

  it('refuses unknown fields and has no field for private data', () => {
    const body = listingsIndexBody() as unknown as Body;
    expect(body.mappings.dynamic).toBe('strict');
    const fields = Object.keys(body.mappings.properties);
    for (const forbidden of [
      'location',
      'minPricePaise',
      'phone',
      'viewCount',
      'rejectionReason',
    ]) {
      expect(fields).not.toContain(forbidden);
    }
    expect(body.mappings.properties.approxLocation?.type).toBe('geo_point');
    expect(body.mappings.properties.attributes?.type).toBe('nested');
  });

  it('only uses filters it defines or that OpenSearch provides', () => {
    const body = listingsIndexBody() as unknown as Body;
    const builtIn = new Set(['lowercase', 'indic_normalization', 'hindi_normalization']);
    const defined = new Set(Object.keys(body.settings.analysis.filter));
    for (const analyzer of Object.values(body.settings.analysis.analyzer)) {
      for (const filter of analyzer.filter ?? []) {
        expect(builtIn.has(filter) || defined.has(filter), filter).toBe(true);
      }
    }
  });
});

describe('SEARCH_SYNONYMS', () => {
  it('links Hindi, English and Hinglish words', () => {
    const mobile = SEARCH_SYNONYMS.find((line) => line.split(', ').includes('mobile'));
    expect(mobile?.split(', ')).toEqual(expect.arrayContaining(['मोबाइल', 'phone', 'फोन']));
  });

  it('has well-formed lines: lower case, comma separated, no term in two groups', () => {
    const seen = new Map<string, string>();
    for (const line of SEARCH_SYNONYMS) {
      expect(line).toBe(line.toLowerCase());
      const terms = line.split(', ');
      expect(terms.length, line).toBeGreaterThan(1);
      for (const term of terms) {
        expect(term.trim(), line).toBe(term);
        expect(seen.get(term), `"${term}" is in two groups`).toBeUndefined();
        seen.set(term, line);
      }
    }
  });
});
