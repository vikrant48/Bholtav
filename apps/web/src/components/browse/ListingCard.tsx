'use client';

import { listingPath, type ListingCard as ListingCardData } from '@bholtav/validation';
import Link from 'next/link';
import favoriteStyles from '@/components/favorites/Favorites.module.css';
import { SaveHeart } from '@/components/favorites/SaveHeart';
import { distanceText, relativeTime } from '@/lib/browse/format';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatPrice } from '@/lib/sell/format';
import styles from './Browse.module.css';

export interface ListingCardProps {
  item: ListingCardData;
  /** Heading level of the title inside the page outline. */
  headingLevel?: 2 | 3;
  /** Show "x km away" (off where distances are not from the buyer, e.g. city pages). */
  showDistance?: boolean;
  /** Load the photo eagerly (cards visible without scrolling). */
  priority?: boolean;
  /** Favourite heart (signed-in users only; left out otherwise). */
  save?: { saved: boolean; onToggle: () => void };
}

/** One listing in results and home rows: photo, price, title, area, distance and age. */
export function ListingCard({
  item,
  headingLevel = 2,
  showDistance = true,
  priority = false,
  save,
}: ListingCardProps) {
  const { t, language } = useI18n();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const place = [
    item.locality,
    showDistance && item.distanceKm !== null
      ? t('listing.card.distance', { distance: distanceText(item.distanceKm, language, t) })
      : null,
  ]
    .filter((part) => part !== null && part !== '')
    .join(' · ');
  const card = (
    <article className={styles.card}>
      <Link href={listingPath(item)} className={styles.cardLink}>
        <div className={styles.cardMedia}>
          {item.coverPhoto === null ? (
            <span className={styles.cardNoPhoto}>{t('myListings.card.no_photo')}</span>
          ) : (
            // Processed CDN image with known size; next/image adds nothing here.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.coverPhoto.url}
              width={item.coverPhoto.width}
              height={item.coverPhoto.height}
              alt=""
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
            />
          )}
          {item.hasVideo || item.sellerVerified ? (
            <span className={styles.cardBadges}>
              {item.hasVideo ? (
                <span className={styles.badge}>{t('listing.card.has_video')}</span>
              ) : null}
              {item.sellerVerified ? (
                <span className={[styles.badge, styles.badgeSuccess].join(' ')}>
                  {t('listing.card.verified')}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
        <div className={styles.cardBody}>
          <p className={styles.cardPrice}>{formatPrice(item.pricePaise, language)}</p>
          <Heading className={styles.cardTitle}>{item.title}</Heading>
          <p className={styles.cardMeta}>
            {t(`listing.condition.${item.condition}`)}
            {item.openToOffers ? ` · ${t('listing.card.open_to_offers')}` : ''}
          </p>
          {place === '' ? null : <p className={styles.cardMeta}>{place}</p>}
          <p className={styles.cardMeta}>
            <time dateTime={item.publishedAt} suppressHydrationWarning>
              {relativeTime(item.publishedAt, language)}
            </time>
          </p>
        </div>
      </Link>
    </article>
  );
  if (save === undefined) return card;
  // The heart sits beside the link, not inside it (a button inside a link is not allowed).
  return (
    <div className={favoriteStyles.cardWrap}>
      {card}
      <SaveHeart title={item.title} saved={save.saved} onToggle={save.onToggle} />
    </div>
  );
}

/** Placeholder card while results load. */
export function ListingCardSkeleton() {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={[styles.skeleton, styles.skeletonMedia].join(' ')} />
      <div className={styles.cardBody}>
        <div className={[styles.skeleton, styles.skeletonLine, styles.skeletonShort].join(' ')} />
        <div className={[styles.skeleton, styles.skeletonLine].join(' ')} />
        <div className={[styles.skeleton, styles.skeletonLine, styles.skeletonShort].join(' ')} />
      </div>
    </div>
  );
}

/** `count` skeleton cards in the grid or list layout, announced once as "Loading…". */
export function ListingSkeletonList({
  count,
  layout = 'grid',
}: {
  count: number;
  layout?: 'grid' | 'list' | 'row';
}) {
  const { t } = useI18n();
  const className = layout === 'list' ? styles.list : layout === 'row' ? styles.row : styles.grid;
  return (
    <div role="status" aria-live="polite">
      <span className={styles.visuallyHidden}>{t('common.loading')}</span>
      <ul className={className} aria-hidden="true" data-testid="listing-skeletons">
        {Array.from({ length: count }, (_, index) => (
          <li key={index}>
            <ListingCardSkeleton />
          </li>
        ))}
      </ul>
    </div>
  );
}
