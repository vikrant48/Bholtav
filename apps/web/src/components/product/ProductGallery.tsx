'use client';

import type { PublicListing } from '@bholtav/validation';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Horizontal movement (px) that counts as a swipe. */
const SWIPE_PX = 40;

export interface ProductGalleryProps {
  title: string;
  photos: PublicListing['photos'];
}

/**
 * Product photos: the large photo with previous / next buttons, thumbnails, arrow keys (when the
 * photo has focus) and swipe on touch screens. The first photo is server-rendered.
 */
export function ProductGallery({ title, photos }: ProductGalleryProps) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const swipeStart = useRef<number | null>(null);
  const total = photos.length;
  const photo = photos[Math.min(index, total - 1)];

  if (photo === undefined) {
    return (
      <div className={styles.galleryStage}>
        <p className={styles.muted}>{t('product.gallery.no_photos')}</p>
      </div>
    );
  }

  const show = (next: number) => {
    setIndex((next + total) % total);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      show(index - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      show(index + 1);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') swipeStart.current = event.clientX;
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start === null) return;
    const moved = event.clientX - start;
    if (moved <= -SWIPE_PX) show(index + 1);
    else if (moved >= SWIPE_PX) show(index - 1);
  };

  const position = t('product.photo_of', { index: index + 1, total });

  return (
    <section className={styles.gallery} aria-label={t('product.gallery.label', { title })}>
      <div
        className={styles.galleryStage}
        tabIndex={total > 1 ? 0 : undefined}
        role="group"
        aria-roledescription="carousel"
        aria-label={position}
        onKeyDown={total > 1 ? onKeyDown : undefined}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          swipeStart.current = null;
        }}
      >
        {/* Processed CDN image with known size; next/image adds nothing here. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.variants.large.url}
          width={photo.variants.large.width}
          height={photo.variants.large.height}
          alt={`${title} – ${position}`}
          fetchPriority={index === 0 ? 'high' : undefined}
          draggable={false}
        />
        {total > 1 ? (
          <>
            <button
              type="button"
              className={[styles.iconButton, styles.prev].join(' ')}
              aria-label={t('product.gallery.previous')}
              onClick={() => {
                show(index - 1);
              }}
            >
              <span aria-hidden="true">‹</span>
            </button>
            <button
              type="button"
              className={[styles.iconButton, styles.next].join(' ')}
              aria-label={t('product.gallery.next')}
              onClick={() => {
                show(index + 1);
              }}
            >
              <span aria-hidden="true">›</span>
            </button>
            <span className={styles.galleryCounter} aria-hidden="true">
              {index + 1} / {total}
            </span>
          </>
        ) : null}
      </div>
      {total > 1 ? (
        <ul className={styles.thumbs}>
          {photos.map((item, itemIndex) => (
            <li key={item.id}>
              <button
                type="button"
                className={styles.thumb}
                aria-label={t('product.gallery.show_photo', { index: itemIndex + 1 })}
                aria-current={itemIndex === index ? 'true' : undefined}
                onClick={() => {
                  show(itemIndex);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.variants.thumb.url}
                  width={item.variants.thumb.width}
                  height={item.variants.thumb.height}
                  alt=""
                  loading="lazy"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
