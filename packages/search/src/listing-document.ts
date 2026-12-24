import { type AttributeDefinition, sitemapShardOf } from '@bholtav/validation';

/** Statuses whose listings are in the index (user decision, Step 10: active only). */
export const INDEXED_LISTING_STATUSES: readonly string[] = ['active'];

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

/** What the indexer reads from the database for one listing. */
export interface ListingIndexSource {
  readonly id: string;
  readonly sellerId: string;
  readonly status: string;
  readonly sellerStatus: string;
  readonly sellerMemberSince: Date;
  /** The seller's Trust Score 0–100 (`user_trust.score`, Step 18); null until first computed. */
  readonly sellerTrustScore: number | null;
  /** Whether the seller counts as verified (Step 11: their phone number is verified). */
  readonly sellerVerified: boolean;
  readonly categoryId: string | null;
  readonly categoryParentId: string | null;
  /** The category's fields (merged with its parent's). */
  readonly categoryFields: readonly AttributeDefinition[];
  readonly title: string | null;
  readonly description: string | null;
  readonly condition: string | null;
  readonly purchaseYear: number | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly pricePaise: number | null;
  readonly openToOffers: boolean;
  /** The public point (~1 km grid). The exact location is never read for the index. */
  readonly approxLocation: GeoPoint | null;
  readonly locality: string | null;
  readonly coverPhoto: {
    readonly url: string;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly photoCount: number;
  readonly hasVideo: boolean;
  readonly createdAt: Date;
  readonly publishedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly updatedAt: Date;
}

export interface ListingAttributeEntry {
  readonly key: string;
  readonly value?: string;
  readonly number?: number;
}

/** One listing in the index. Built field by field: nothing private can slip in. */
export interface ListingSearchDocument {
  readonly id: string;
  readonly sellerId: string;
  readonly status: string;
  readonly categoryId: string;
  readonly categoryIds: string[];
  readonly title: string;
  readonly description: string;
  readonly condition: string;
  readonly purchaseYear: number | null;
  readonly pricePaise: number;
  readonly openToOffers: boolean;
  /** OpenSearch geo_point order: `lon`, not `lng`. */
  readonly approxLocation: { readonly lat: number; readonly lon: number };
  readonly locality: string | null;
  readonly attributes: ListingAttributeEntry[];
  readonly attributeText: string[];
  readonly coverPhoto: {
    readonly url: string;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly photoCount: number;
  readonly hasVideo: boolean;
  readonly sellerTrustScore: number | null;
  readonly sellerVerified: boolean;
  readonly sellerMemberSince: string;
  /** Sitemap shard of the listing (0–255, Step 12), so each shard's sitemap is one query. */
  readonly sitemapShard: number;
  readonly createdAt: string;
  readonly publishedAt: string;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
}

/**
 * The document for a listing, or null when the listing must not be in the index: not active,
 * its seller is not active, or (impossible for an active listing) a required field is missing.
 */
export function toListingSearchDocument(source: ListingIndexSource): ListingSearchDocument | null {
  if (!INDEXED_LISTING_STATUSES.includes(source.status) || source.sellerStatus !== 'active') {
    return null;
  }
  const { categoryId, title, description, condition, pricePaise, approxLocation, publishedAt } =
    source;
  if (
    categoryId === null ||
    title === null ||
    description === null ||
    condition === null ||
    pricePaise === null ||
    approxLocation === null ||
    publishedAt === null
  ) {
    return null;
  }
  const { attributes, attributeText } = attributeEntries(source.categoryFields, source.details);
  return {
    id: source.id,
    sellerId: source.sellerId,
    status: source.status,
    categoryId,
    categoryIds:
      source.categoryParentId === null ? [categoryId] : [categoryId, source.categoryParentId],
    title,
    description,
    condition,
    purchaseYear: source.purchaseYear,
    pricePaise,
    openToOffers: source.openToOffers,
    approxLocation: { lat: approxLocation.lat, lon: approxLocation.lng },
    locality: source.locality,
    attributes,
    attributeText,
    coverPhoto: source.coverPhoto,
    photoCount: source.photoCount,
    hasVideo: source.hasVideo,
    sellerTrustScore: source.sellerTrustScore,
    sellerVerified: source.sellerVerified,
    sellerMemberSince: source.sellerMemberSince.toISOString(),
    sitemapShard: sitemapShardOf(source.id),
    createdAt: source.createdAt.toISOString(),
    publishedAt: publishedAt.toISOString(),
    expiresAt: source.expiresAt?.toISOString() ?? null,
    updatedAt: source.updatedAt.toISOString(),
  };
}

/**
 * Category details as index entries. Filterable fields become `attributes` (choices as `value`,
 * yes/no as "true"/"false", numbers and years as `number`); option labels (every language) and
 * free text become `attributeText`, so typing "Samsung" or "सैमसंग" finds the brand.
 * Values that do not fit the field definition are skipped.
 */
export function attributeEntries(
  fields: readonly AttributeDefinition[],
  details: Readonly<Record<string, unknown>>,
): { attributes: ListingAttributeEntry[]; attributeText: string[] } {
  const attributes: ListingAttributeEntry[] = [];
  const text = new Set<string>();
  for (const field of fields) {
    const raw = details[field.key];
    if (raw === undefined || raw === null) continue;
    switch (field.type) {
      case 'select':
      case 'multiselect': {
        const values = Array.isArray(raw) ? raw : [raw];
        for (const value of values) {
          if (typeof value !== 'string') continue;
          const option = field.options.find((candidate) => candidate.value === value);
          if (option === undefined) continue;
          if (field.filterable) attributes.push({ key: field.key, value });
          for (const label of Object.values(option.label)) {
            if (typeof label === 'string' && label.trim() !== '') text.add(label.trim());
          }
        }
        break;
      }
      case 'boolean':
        if (typeof raw === 'boolean' && field.filterable) {
          attributes.push({ key: field.key, value: String(raw) });
        }
        break;
      case 'number':
      case 'integer':
      case 'year':
        if (typeof raw === 'number' && Number.isFinite(raw) && field.filterable) {
          attributes.push({ key: field.key, number: raw });
        }
        break;
      case 'text':
        if (typeof raw === 'string' && raw.trim() !== '') text.add(raw.trim());
        break;
    }
  }
  return { attributes, attributeText: [...text] };
}
