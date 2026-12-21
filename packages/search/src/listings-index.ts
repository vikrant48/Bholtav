import { SEARCH_SYNONYMS } from './synonyms.js';

/**
 * The listings index (brief §4: OpenSearch is for browse/search only; PostgreSQL is the source of
 * truth). Readers and writers use the alias `<prefix>-listings`; the alias points at one concrete
 * index `<prefix>-listings-v<version>-<timestamp>`, so a full reindex builds a new index and swaps
 * the alias atomically.
 *
 * Bump LISTINGS_INDEX_VERSION when the settings or mappings change, and run a full reindex.
 */
export const LISTINGS_INDEX_VERSION = 3;

export function listingsAlias(prefix: string): string {
  return `${prefix}-listings`;
}

/** Pattern matching every concrete listings index of this prefix (any version). */
export function listingsIndexPattern(prefix: string): string {
  return `${prefix}-listings-v*`;
}

/** A new concrete index name, unique per second. */
export function newListingsIndexName(prefix: string, now: Date = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
  return `${prefix}-listings-v${String(LISTINGS_INDEX_VERSION)}-${stamp}`;
}

export interface ListingsIndexOptions {
  /** Primary shards. One is right until the index holds tens of millions of documents. */
  readonly shards?: number;
  /** Replicas (0 on a single local node; at least 1 in production). */
  readonly replicas?: number;
}

/** Text analysis (needs the `analysis-icu` plugin, which AWS OpenSearch Service includes). */
const analysis = {
  char_filter: {
    // Zero-width joiner/non-joiner change how Devanagari is drawn, not what it says.
    zero_width: { type: 'mapping', mappings: ['\\u200C=>', '\\u200D=>'] },
  },
  filter: {
    bholtav_synonyms: { type: 'synonym_graph', synonyms: [...SEARCH_SYNONYMS], lenient: true },
    // Devanagari (and accented Latin) → plain ASCII Latin, so "गाड़ी" and "gadi" meet.
    to_latin: { type: 'icu_transform', id: 'Any-Latin; Latin-ASCII; Lower()' },
    // Hinglish spellings vary in doubled letters ("gaadi"/"gadi", "kitaab"/"kitab").
    collapse_repeats: { type: 'pattern_replace', pattern: '(.)\\1+', replacement: '$1' },
    drop_apostrophes: { type: 'pattern_replace', pattern: "['’]", replacement: '' },
  },
  analyzer: {
    /** Main text field when indexing: any language, no stemming. */
    bholtav_index: {
      type: 'custom',
      char_filter: ['zero_width'],
      tokenizer: 'icu_tokenizer',
      filter: ['lowercase', 'indic_normalization', 'hindi_normalization'],
    },
    /** Main text field when searching: the same, plus the Hindi/English/Hinglish synonyms. */
    bholtav_search: {
      type: 'custom',
      char_filter: ['zero_width'],
      tokenizer: 'icu_tokenizer',
      filter: ['lowercase', 'indic_normalization', 'hindi_normalization', 'bholtav_synonyms'],
    },
    /** Transliterated sub-field: everything in ASCII Latin letters. */
    bholtav_translit: {
      type: 'custom',
      char_filter: ['zero_width'],
      tokenizer: 'icu_tokenizer',
      filter: ['to_latin', 'drop_apostrophes', 'collapse_repeats'],
    },
  },
} as const;

/** A text field searched in every language: main, English, Hindi and transliterated forms. */
function multilingualText(): Record<string, unknown> {
  return {
    type: 'text',
    analyzer: 'bholtav_index',
    search_analyzer: 'bholtav_search',
    fields: {
      en: { type: 'text', analyzer: 'english' },
      hi: { type: 'text', analyzer: 'hindi' },
      translit: { type: 'text', analyzer: 'bholtav_translit' },
    },
  };
}

/**
 * Field mappings. `dynamic: strict`: a document with an unknown field is refused, so nothing is
 * indexed by accident (the exact location and the hidden minimum price are never in a document).
 *
 * Facets (Step 11) use: `pricePaise` (ranges/histogram), `condition` (terms), `attributes` (nested
 * terms per key, numeric ranges), `publishedAt`/`createdAt` (date ranges), `sellerTrustScore`.
 */
const listingProperties = {
  id: { type: 'keyword' },
  sellerId: { type: 'keyword' },
  status: { type: 'keyword' },
  /** The listing's own (leaf) category. */
  categoryId: { type: 'keyword' },
  /** The leaf and its parent, so browsing a top-level category finds its sub-categories. */
  categoryIds: { type: 'keyword' },
  title: multilingualText(),
  description: multilingualText(),
  condition: { type: 'keyword' },
  purchaseYear: { type: 'short' },
  pricePaise: { type: 'long' },
  openToOffers: { type: 'boolean' },
  /** The public ~1 km point (never the exact location). */
  approxLocation: { type: 'geo_point' },
  locality: {
    ...multilingualText(),
    fields: {
      ...(multilingualText().fields as Record<string, unknown>),
      keyword: { type: 'keyword', ignore_above: 120 },
    },
  },
  /** Filterable category fields: one entry per value (`value` for choices, `number` for numbers). */
  attributes: {
    type: 'nested',
    properties: {
      key: { type: 'keyword' },
      value: { type: 'keyword' },
      number: { type: 'double' },
    },
  },
  /** Words from category fields that buyers may type (option labels, free text such as model). */
  attributeText: multilingualText(),
  coverPhoto: { type: 'object', enabled: false },
  photoCount: { type: 'short' },
  hasVideo: { type: 'boolean' },
  /** Trust Score of the seller (null until Step 18). */
  sellerTrustScore: { type: 'float' },
  /** "Verified seller" (Step 11: a verified phone number; Step 17/18 may tighten it). */
  sellerVerified: { type: 'boolean' },
  sellerMemberSince: { type: 'date' },
  /** Sitemap shard (Step 12): the last byte of the ID, 0–255. */
  sitemapShard: { type: 'short' },
  createdAt: { type: 'date' },
  publishedAt: { type: 'date' },
  expiresAt: { type: 'date' },
  updatedAt: { type: 'date' },
} as const;

/**
 * The listing fields' mappings. The saved-searches percolator index (saved-searches-index.ts) has
 * the same fields, so saved-search queries are parsed exactly like searches.
 */
export function listingFieldMappings(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(listingProperties)) as Record<string, unknown>;
}

/** Index settings: shards, replicas, refresh and the text analysis the listing fields use. */
export function listingsIndexSettings(options: ListingsIndexOptions = {}): Record<string, unknown> {
  return {
    index: {
      number_of_shards: options.shards ?? 1,
      number_of_replicas: options.replicas ?? 0,
      // Bulk reindexing sets this to -1 and back; live updates are visible within a second.
      refresh_interval: '1s',
      max_result_window: 10_000,
    },
    analysis: JSON.parse(JSON.stringify(analysis)) as Record<string, unknown>,
  };
}

/** Body for `indices.create`. */
export function listingsIndexBody(options: ListingsIndexOptions = {}): Record<string, unknown> {
  return {
    settings: listingsIndexSettings(options),
    mappings: { dynamic: 'strict', properties: listingFieldMappings() },
  };
}
