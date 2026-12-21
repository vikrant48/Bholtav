'use client';

import type { SavedListing } from '@bholtav/api-client';
import { listingPath } from '@bholtav/validation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatPrice } from '@/lib/sell/format';
import styles from './Favorites.module.css';

/** Unavailable listings (no longer public) have no product page. */
export function savedListingHref(listing: SavedListing): string | null {
  return listing.status === 'unavailable' ? null : listingPath(listing);
}

function Thumb({ listing }: { listing: SavedListing }) {
  const { t } = useI18n();
  return (
    <div className={styles.thumb}>
      {listing.coverPhoto === null ? (
        <span>{t('myListings.card.no_photo')}</span>
      ) : (
        // Processed CDN image with known size; next/image adds nothing here.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={listing.coverPhoto.url}
          width={listing.coverPhoto.width}
          height={listing.coverPhoto.height}
          alt=""
          loading="lazy"
          decoding="async"
        />
      )}
    </div>
  );
}

export interface SavedListingItemProps {
  listing: SavedListing;
  /** Extra badges (e.g. "Price dropped"). */
  badges?: ReactNode;
  /** Buttons (e.g. Remove). */
  actions?: ReactNode;
}

/**
 * One saved or recently viewed listing in a list: photo, price, title, status. Listings that are
 * no longer public are greyed out and show only their title.
 */
export function SavedListingItem({ listing, badges, actions }: SavedListingItemProps) {
  const { t, language } = useI18n();
  const href = savedListingHref(listing);
  const unavailable = listing.status === 'unavailable';
  return (
    <li
      className={[styles.item, unavailable ? styles.itemUnavailable : null]
        .filter(Boolean)
        .join(' ')}
    >
      <Thumb listing={listing} />
      <div className={styles.body}>
        <h2 className={styles.itemTitle}>
          {href === null ? listing.title : <Link href={href}>{listing.title}</Link>}
        </h2>
        {listing.pricePaise === null ? null : (
          <p className={styles.price}>{formatPrice(listing.pricePaise, language)}</p>
        )}
        <div className={styles.badges}>
          {unavailable ? (
            <span className={browseStyles.badge}>{t('favorites.unavailable')}</span>
          ) : null}
          {listing.status === 'reserved' || listing.status === 'sold' ? (
            <span
              className={[
                browseStyles.badge,
                listing.status === 'sold' ? browseStyles.badgeDanger : browseStyles.badgeWarning,
              ].join(' ')}
            >
              {t(`listing.status.${listing.status}`)}
            </span>
          ) : null}
          {badges}
        </div>
        {listing.locality === null ? null : <p className={styles.meta}>{listing.locality}</p>}
        {actions === undefined ? null : <div className={styles.actions}>{actions}</div>}
      </div>
    </li>
  );
}

/** A small card for the home page's "Recently viewed" row. */
export function SavedListingTile({ listing }: { listing: SavedListing }) {
  const { language } = useI18n();
  const href = savedListingHref(listing);
  if (href === null) return null;
  return (
    <article className={browseStyles.card}>
      <Link href={href} className={browseStyles.cardLink}>
        <div className={browseStyles.cardMedia}>
          {listing.coverPhoto === null ? null : (
            // Processed CDN image with known size; next/image adds nothing here.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={listing.coverPhoto.url}
              width={listing.coverPhoto.width}
              height={listing.coverPhoto.height}
              alt=""
              loading="lazy"
              decoding="async"
            />
          )}
        </div>
        <div className={browseStyles.cardBody}>
          {listing.pricePaise === null ? null : (
            <p className={browseStyles.cardPrice}>{formatPrice(listing.pricePaise, language)}</p>
          )}
          <h3 className={browseStyles.cardTitle}>{listing.title}</h3>
        </div>
      </Link>
    </article>
  );
}
