import type { PublicListing } from '@bholtav/validation';
import type { Metadata } from 'next';

/** Longest meta description we write (search engines cut around 155–160 characters). */
export const MAX_DESCRIPTION_LENGTH = 160;

/** Whitespace collapsed and cut at a word boundary with "…" when longer than `max`. */
export function trimDescription(text: string, max: number = MAX_DESCRIPTION_LENGTH): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface ProductMetadataInput {
  /** Canonical absolute URL. */
  readonly url: string;
  /** The price as shown (`₹35,000`). */
  readonly price: string;
  /** The site name (`Bholtav`). */
  readonly siteName: string;
}

/**
 * Metadata of a product page: `<title> - <price>` (the root layout adds ` | Bholtav`), the trimmed
 * description, canonical URL, Open Graph and a large Twitter card with the first photo. `og:type`
 * is `product`, which Next's typed Open Graph does not offer, so the page renders that tag itself.
 * Sold listings are not indexed.
 */
export function productMetadata(listing: PublicListing, input: ProductMetadataInput): Metadata {
  const title = `${listing.title} - ${input.price}`;
  const description = trimDescription(listing.description);
  const photo = listing.photos[0]?.variants.large;
  const images =
    photo === undefined
      ? undefined
      : [{ url: photo.url, width: photo.width, height: photo.height, alt: listing.title }];
  return {
    title,
    description,
    alternates: { canonical: input.url },
    openGraph: {
      title: `${title} | ${input.siteName}`,
      description,
      url: input.url,
      siteName: input.siteName,
      ...(images === undefined ? {} : { images }),
    },
    twitter: {
      card: images === undefined ? 'summary' : 'summary_large_image',
      title: `${title} | ${input.siteName}`,
      description,
      ...(images === undefined ? {} : { images: images.map((image) => image.url) }),
    },
    ...(listing.status === 'sold' ? { robots: { index: false, follow: true } } : {}),
  };
}

export interface BrowseMetadataInput {
  /** The page heading (`Mobiles for sale`); the root layout adds ` | Bholtav`. */
  readonly title: string;
  readonly description: string;
  /** Canonical absolute URL (without filters). */
  readonly url: string;
  readonly siteName: string;
}

/** Metadata of a category, city or city + category page. */
export function browseMetadata(input: BrowseMetadataInput): Metadata {
  const description = trimDescription(input.description);
  return {
    title: input.title,
    description,
    alternates: { canonical: input.url },
    openGraph: {
      type: 'website',
      title: `${input.title} | ${input.siteName}`,
      description,
      url: input.url,
      siteName: input.siteName,
    },
    twitter: { card: 'summary', title: `${input.title} | ${input.siteName}`, description },
  };
}
