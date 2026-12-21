import { categoryPath, listingIdFromSlug, listingPath, listingSlug } from '@bholtav/validation';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { JsonLd } from '@/components/JsonLd';
import { localizedText } from '@/lib/browse/format';
import { getRequestLanguage, getServerTranslator } from '@/lib/i18n/server';
import { breadcrumbJsonLd, productJsonLd, rupeesDecimal } from '@/lib/seo/json-ld';
import { productMetadata } from '@/lib/seo/metadata';
import { absoluteUrl } from '@/lib/seo/site-url';
import { formatPrice } from '@/lib/sell/format';
import { getCategory, getPublicListing } from '@/lib/server/api';
import { getBuyerLocation } from '@/lib/server/buyer-location';
import { ProductScreen } from '@/screens/ProductScreen';

/** The path segment as the visitor typed it (decoded), or null when it is not valid. */
function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** The listing behind `/item/<slug>-<id>` (null: not found or not public). */
async function loadListing(segment: string) {
  const decoded = decodeSegment(segment);
  const id = decoded === null ? null : listingIdFromSlug(decoded);
  if (decoded === null || id === null) return null;
  const location = await getBuyerLocation();
  const listing = await getPublicListing(id, location?.lat ?? null, location?.lng ?? null);
  return listing === null ? null : { listing, decoded };
}

export async function generateMetadata({ params }: PageProps<'/item/[slug]'>): Promise<Metadata> {
  const loaded = await loadListing((await params).slug);
  if (loaded === null) return {};
  const [t, { language }] = await Promise.all([getServerTranslator(), getRequestLanguage()]);
  return productMetadata(loaded.listing, {
    url: absoluteUrl(listingPath(loaded.listing)),
    price: formatPrice(loaded.listing.pricePaise, language),
    siteName: t('app.name'),
  });
}

/**
 * `/item/<title slug>-<listing id>`: the product page, server-rendered for search engines.
 * Old or edited slugs redirect (308) to the canonical path; reserved and sold listings stay
 * reachable by link (sold ones are not indexed).
 */
export default async function ProductPage({ params }: PageProps<'/item/[slug]'>) {
  const loaded = await loadListing((await params).slug);
  if (loaded === null) notFound();
  const { listing, decoded } = loaded;
  if (decoded !== `${listingSlug(listing.title)}-${listing.id}`) {
    permanentRedirect(listingPath(listing));
  }

  const [t, { language }, category] = await Promise.all([
    getServerTranslator(),
    getRequestLanguage(),
    getCategory(listing.categoryId).catch(() => null),
  ]);
  const url = absoluteUrl(listingPath(listing));
  const categoryName = category === null ? undefined : localizedText(category.name, language);
  const crumbs = [
    { name: t('tabs.home'), url: absoluteUrl('/') },
    ...(category?.parent
      ? [
          {
            name: localizedText(category.parent.name, language),
            url: absoluteUrl(categoryPath(category.parent.slug)),
          },
        ]
      : []),
    ...(category === null || categoryName === undefined
      ? []
      : [{ name: categoryName, url: absoluteUrl(categoryPath(category.slug)) }]),
    { name: listing.title, url },
  ];

  return (
    <>
      {/* Open Graph type and price (React hoists these into <head>). */}
      <meta property="og:type" content="product" />
      <meta property="product:price:amount" content={rupeesDecimal(listing.pricePaise)} />
      <meta property="product:price:currency" content="INR" />
      <JsonLd
        data={productJsonLd(listing, {
          url,
          ...(categoryName === undefined ? {} : { categoryName }),
        })}
      />
      <JsonLd data={breadcrumbJsonLd(crumbs)} />
      <ProductScreen listing={listing} category={category} url={url} t={t} language={language} />
    </>
  );
}
