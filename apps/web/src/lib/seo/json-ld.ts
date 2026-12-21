import type { PublicListing } from '@bholtav/validation';

/*
 * Structured data (schema.org JSON-LD) for the product page. Only public listing fields are used:
 * never the exact location, the hidden minimum price or contact details.
 */

type ItemCondition = PublicListing['condition'];

const SCHEMA = 'https://schema.org';

const CONDITION: Readonly<Record<ItemCondition, string>> = {
  new: `${SCHEMA}/NewCondition`,
  like_new: `${SCHEMA}/UsedCondition`,
  good: `${SCHEMA}/UsedCondition`,
  fair: `${SCHEMA}/UsedCondition`,
  needs_repair: `${SCHEMA}/DamagedCondition`,
};

const AVAILABILITY: Readonly<Record<PublicListing['status'], string>> = {
  active: `${SCHEMA}/InStock`,
  reserved: `${SCHEMA}/LimitedAvailability`,
  sold: `${SCHEMA}/SoldOut`,
};

export function schemaItemCondition(condition: ItemCondition): string {
  return CONDITION[condition];
}

/** Paise as a rupee amount with two decimals (`"35000.00"`), exact for any integer amount. */
export function rupeesDecimal(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new RangeError(`Expected a non-negative integer amount in paise, got ${String(paise)}`);
  }
  return `${String(Math.trunc(paise / 100))}.${String(paise % 100).padStart(2, '0')}`;
}

export interface ProductJsonLdInput {
  /** Canonical absolute URL of the product page. */
  readonly url: string;
  /** Category name in the page language (optional). */
  readonly categoryName?: string;
}

/** schema.org Product with one Offer. */
export function productJsonLd(
  listing: PublicListing,
  { url, categoryName }: ProductJsonLdInput,
): Record<string, unknown> {
  const condition = schemaItemCondition(listing.condition);
  return {
    '@context': SCHEMA,
    '@type': 'Product',
    name: listing.title,
    description: listing.description,
    image: listing.photos.map((photo) => photo.variants.large.url),
    sku: listing.id,
    productID: listing.id,
    url,
    itemCondition: condition,
    ...(categoryName === undefined ? {} : { category: categoryName }),
    offers: {
      '@type': 'Offer',
      url,
      price: rupeesDecimal(listing.pricePaise),
      priceCurrency: 'INR',
      availability: AVAILABILITY[listing.status],
      itemCondition: condition,
    },
  };
}

export interface BreadcrumbItem {
  readonly name: string;
  /** Absolute URL. */
  readonly url: string;
}

/** schema.org BreadcrumbList (positions start at 1). */
export function breadcrumbJsonLd(items: readonly BreadcrumbItem[]): Record<string, unknown> {
  return {
    '@context': SCHEMA,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/**
 * JSON for a `<script type="application/ld+json">`: `<`, `>` and `&` (and the JavaScript line
 * separators) are written as Unicode escapes, so text such as `</script>` in a title cannot end the
 * script element. The JSON value is unchanged.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
