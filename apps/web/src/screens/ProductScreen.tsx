import type { Translate } from '@bholtav/i18n';
import {
  categoryPath,
  listingSpecs,
  type CategoryDetail,
  type ListingSpec,
  type PublicListing,
  type SupportedLanguage,
} from '@bholtav/validation';
import Link from 'next/link';
import styles from '@/components/browse/Browse.module.css';
import { Notice } from '@/components/Notice';
import { ApproxAreaMap } from '@/components/product/ApproxAreaMap';
import { ProductActions } from '@/components/product/ProductActions';
import { ProductGallery } from '@/components/product/ProductGallery';
import { ProductVideo } from '@/components/product/ProductVideo';
import trustStyles from '@/components/trust/Trust.module.css';
import { TrustSummaryView } from '@/components/trust/TrustSummaryView';
import { distanceText, localizedText, monthYear, relativeTime } from '@/lib/browse/format';
import { formatPrice, intlLocale } from '@/lib/sell/format';
import { publicProfilePath } from '@/lib/trust/trust';

export interface ProductScreenProps {
  listing: PublicListing;
  /** The listing's category with its fields (null when it could not be loaded). */
  category: CategoryDetail | null;
  /** Absolute canonical URL (shared by the Share button). */
  url: string;
  t: Translate;
  language: SupportedLanguage;
  now?: Date;
}

function specText(spec: ListingSpec, language: SupportedLanguage, t: Translate): string {
  switch (spec.value.kind) {
    case 'text':
      return spec.value.text;
    case 'options':
      return spec.value.labels.map((label) => localizedText(label, language)).join(', ');
    case 'number': {
      const number = new Intl.NumberFormat(intlLocale(language)).format(spec.value.value);
      return spec.value.unit === undefined
        ? number
        : `${number} ${localizedText(spec.value.unit, language)}`;
    }
    case 'boolean':
      return spec.value.value ? t('common.yes') : t('common.no');
  }
}

/**
 * The product page (server component). Interactive parts are small client components: gallery,
 * video, area map and the action buttons. Only public listing data is shown: an approximate area
 * (never the exact point), no hidden minimum price and no phone number. The seller card shows the
 * seller's Trust Score (or "New"), badges and stats (Step 18) and links to their public profile.
 */
export function ProductScreen({
  listing,
  category,
  url,
  t,
  language,
  now = new Date(),
}: ProductScreenProps) {
  const price = formatPrice(listing.pricePaise, language);
  const specs = category === null ? [] : listingSpecs(category.attributes, listing.details);
  const rows: { key: string; label: string; value: string }[] = [
    {
      key: 'condition',
      label: t('product.condition'),
      value: t(`listing.condition.${listing.condition}`),
    },
    ...specs.map((spec) => ({
      key: `spec-${spec.key}`,
      label: localizedText(spec.label, language),
      value: specText(spec, language, t),
    })),
    ...(listing.purchaseYear === null
      ? []
      : [
          {
            key: 'purchaseYear',
            label: t('product.purchase_year'),
            value: String(listing.purchaseYear),
          },
        ]),
    ...(listing.reasonForSelling === null || listing.reasonForSelling.trim() === ''
      ? []
      : [
          {
            key: 'reason',
            label: t('product.reason_for_selling'),
            value: listing.reasonForSelling,
          },
        ]),
  ];

  const crumbs: { label: string; href: string }[] = [{ label: t('tabs.home'), href: '/' }];
  if (category !== null && category.parent !== null) {
    crumbs.push({
      label: localizedText(category.parent.name, language),
      href: categoryPath(category.parent.slug),
    });
  }
  if (category !== null) {
    crumbs.push({
      label: localizedText(category.name, language),
      href: categoryPath(category.slug),
    });
  }

  const sellerInitial = Array.from(listing.seller.displayName.trim())[0]?.toUpperCase() ?? '?';

  return (
    <div className={styles.page}>
      <nav className={styles.breadcrumb} aria-label={t('browse.breadcrumb')}>
        <ol>
          {crumbs.map((crumb) => (
            <li key={crumb.href}>
              <Link href={crumb.href}>{crumb.label}</Link>
            </li>
          ))}
          <li>
            <span aria-current="page">{listing.title}</span>
          </li>
        </ol>
      </nav>

      <div className={styles.product}>
        <div className={styles.productMain}>
          <ProductGallery title={listing.title} photos={listing.photos} />

          {listing.video === null ? null : (
            <section className={styles.section} aria-labelledby="product-video">
              <h2 id="product-video" className={styles.sectionTitle}>
                {t('product.video')}
              </h2>
              <ProductVideo
                streamUrl={listing.video.streamUrl}
                thumbnailUrl={listing.video.thumbnailUrl}
                title={listing.title}
              />
            </section>
          )}

          <section className={styles.panel} aria-labelledby="product-details">
            <h2 id="product-details" className={styles.sectionTitle}>
              {t('product.details')}
            </h2>
            <dl className={styles.specs}>
              {rows.map((row) => (
                <div key={row.key} style={{ display: 'contents' }}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={styles.panel} aria-labelledby="product-description">
            <h2 id="product-description" className={styles.sectionTitle}>
              {t('product.description')}
            </h2>
            <p className={styles.description}>{listing.description}</p>
          </section>

          <section className={styles.panel} aria-labelledby="product-location">
            <h2 id="product-location" className={styles.sectionTitle}>
              {t('product.location')}
            </h2>
            {listing.locality === null && listing.distanceKm === null ? null : (
              <p className={styles.metaRow}>
                {listing.locality === null ? null : <strong>{listing.locality}</strong>}
                {listing.distanceKm === null ? null : (
                  <span className={styles.muted}>
                    {t('product.distance', {
                      distance: distanceText(listing.distanceKm, language, t),
                    })}
                  </span>
                )}
              </p>
            )}
            <ApproxAreaMap center={listing.approxLocation} />
            <p className={styles.small}>{t('product.location.approx')}</p>
          </section>
        </div>

        <aside className={styles.productSide}>
          <section className={styles.panel}>
            <h1 className={styles.productTitle}>{listing.title}</h1>
            <p className={styles.price}>{price}</p>
            <div className={styles.metaRow}>
              {listing.openToOffers ? (
                <span className={[styles.badge, styles.badgeInfo].join(' ')}>
                  {t('product.open_to_offers')}
                </span>
              ) : null}
              {listing.status === 'active' ? null : (
                <span
                  className={[
                    styles.badge,
                    listing.status === 'sold' ? styles.badgeDanger : styles.badgeWarning,
                  ].join(' ')}
                >
                  {t(`listing.status.${listing.status}`)}
                </span>
              )}
              <span className={styles.badge}>{t(`listing.condition.${listing.condition}`)}</span>
            </div>
            <p className={styles.small}>
              <time dateTime={listing.publishedAt}>
                {t('product.posted', { time: relativeTime(listing.publishedAt, language, now) })}
              </time>
            </p>
            <ProductActions
              listing={{
                id: listing.id,
                title: listing.title,
                status: listing.status,
                sellerId: listing.seller.id,
              }}
              shareUrl={url}
              shareText={t('product.share.text', { title: listing.title, price })}
            />
          </section>

          <section className={styles.panel} aria-labelledby="product-seller">
            <h2 id="product-seller" className={styles.sectionTitle}>
              {t('product.seller')}
            </h2>
            <div className={styles.seller}>
              <span className={styles.avatar} aria-hidden="true">
                {listing.seller.avatarUrl === null ? (
                  sellerInitial
                ) : (
                  // Processed CDN avatar; next/image adds nothing here.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={listing.seller.avatarUrl}
                    alt=""
                    width={56}
                    height={56}
                    loading="lazy"
                  />
                )}
              </span>
              <div>
                <p className={styles.sellerName}>{listing.seller.displayName}</p>
                <p className={styles.small}>
                  {t('product.seller.member_since', {
                    date: monthYear(listing.seller.memberSince, language),
                  })}
                </p>
              </div>
            </div>
            <TrustSummaryView trust={listing.seller.trust} t={t} language={language} explain />
            <Link href={publicProfilePath(listing.seller.id)} className={trustStyles.profileLink}>
              {t('profile.public.view_profile')}
            </Link>
          </section>

          <Notice>{t('product.safety')}</Notice>
        </aside>
      </div>
    </div>
  );
}
