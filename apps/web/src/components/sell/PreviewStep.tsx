'use client';

import type { AttributeDefinition, Media } from '@bholtav/api-client';
import type { SellDraftValues, SellStep } from '@bholtav/validation';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { detailRows } from '@/lib/sell/details';
import { formatPrice } from '@/lib/sell/format';
import { mediaKey } from '@/lib/sell/wizard-listing';
import styles from './Sell.module.css';

export interface PreviewStepProps {
  values: SellDraftValues;
  media: ReadonlyMap<string, Media>;
  /** Local photo previews by media ID (shown until the server's thumbnails exist). */
  previews: ReadonlyMap<string, string>;
  categoryName: string | null;
  fields: readonly AttributeDefinition[] | null;
  /** Steps that still miss something (local checks and the server's publish answer). */
  stepsToFix: readonly SellStep[];
  onGoTo: (step: SellStep) => void;
  /** Shows "Edit …" buttons next to each part (not for read-only listings). */
  canEdit: boolean;
  /** Null when the listing cannot be published from here (edit mode, read-only). */
  publish: {
    label: string;
    busy: boolean;
    error: string | null;
    /** When the error is a limit with a known end (new accounts, Step 19): when to try again. */
    retryAt?: string | null;
    onPublish: () => void;
  } | null;
}

/** Step 7: the listing as buyers will see it, what is still missing, and Publish. */
export function PreviewStep({
  values,
  media,
  previews,
  categoryName,
  fields,
  stepsToFix,
  onGoTo,
  canEdit,
  publish,
}: PreviewStepProps) {
  const { t, translateError, language } = useI18n();
  const photos = values.photoIds.map((id) => {
    const item = media.get(mediaKey(id));
    return {
      id,
      url: item?.image?.variants.medium.url ?? previews.get(mediaKey(id)) ?? null,
    };
  });
  const video = values.videoId === null ? null : (media.get(mediaKey(values.videoId)) ?? null);
  const rows =
    fields === null
      ? []
      : detailRows(fields, values.details, language, {
          yes: t('sell.details.yes'),
          no: t('sell.details.no'),
        });

  const editButton = (step: SellStep) =>
    !canEdit ? null : (
      <Button
        inline
        variant="ghost"
        onClick={() => {
          onGoTo(step);
        }}
      >
        {t('sell.preview.edit_step', { step: t(`sell.step.${step}`) })}
      </Button>
    );

  return (
    <div className={styles.stack}>
      <article className={styles.previewCard}>
        <div className={styles.sectionHeader}>
          <span className={styles.small}>{categoryName ?? ''}</span>
          {editButton('photos')}
        </div>
        {photos.length === 0 ? null : (
          <ul className={styles.gallery}>
            {photos.map((photo, index) => (
              <li key={photo.id}>
                {photo.url === null ? null : (
                  // Processed CDN images or local previews; next/image adds nothing here.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo.url} alt={t('sell.photos.photo_label', { index: index + 1 })} />
                )}
              </li>
            ))}
          </ul>
        )}

        <div className={styles.sectionHeader}>
          <h3 className={styles.previewTitle}>{values.title ?? ''}</h3>
          {editButton('details')}
        </div>
        <div className={styles.sectionHeader}>
          <div>
            {values.pricePaise === null ? null : (
              <p className={styles.price}>{formatPrice(values.pricePaise, language)}</p>
            )}
            <p className={styles.small}>
              {values.openToOffers
                ? t('sell.preview.open_to_offers')
                : t('sell.preview.asking_price_only')}
            </p>
            {values.minPricePaise === null ? null : (
              <p className={styles.small}>
                {t('sell.preview.min_price', {
                  price: formatPrice(values.minPricePaise, language),
                })}
              </p>
            )}
          </div>
          {editButton('price')}
        </div>

        <dl className={styles.specs}>
          {values.condition === null ? null : (
            <>
              <dt>{t('sell.preview.condition')}</dt>
              <dd>{t(`listing.condition.${values.condition}`)}</dd>
            </>
          )}
          {values.purchaseYear === null ? null : (
            <>
              <dt>{t('sell.preview.purchase_year')}</dt>
              <dd>{values.purchaseYear}</dd>
            </>
          )}
          {rows.map((row) => (
            <div key={row.key} style={{ display: 'contents' }}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>

        {values.description === null ? null : (
          <section className={styles.stack} style={{ gap: '0.375rem' }}>
            <h4 className={styles.sectionTitle}>{t('sell.preview.description')}</h4>
            <p className={styles.description}>{values.description}</p>
          </section>
        )}
        {values.reasonForSelling === null || values.reasonForSelling.trim() === '' ? null : (
          <section className={styles.stack} style={{ gap: '0.375rem' }}>
            <h4 className={styles.sectionTitle}>{t('sell.preview.reason')}</h4>
            <p className={styles.description}>{values.reasonForSelling}</p>
          </section>
        )}

        <section className={styles.stack} style={{ gap: '0.375rem' }}>
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>{t('sell.preview.video')}</h4>
            {editButton('video')}
          </div>
          {video?.video?.thumbnailUrl === undefined ? null : (
            // Mux thumbnail of the processed clip.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.thumbnail}
              src={video.video.thumbnailUrl}
              alt={t('sell.video.thumbnail')}
            />
          )}
        </section>

        <div className={styles.sectionHeader}>
          <p className={styles.muted}>
            {values.locality === null || values.locality.trim() === ''
              ? t('sell.preview.approx_area_unknown')
              : t('sell.preview.approx_area', { locality: values.locality })}
          </p>
          {editButton('location')}
        </div>
      </article>

      {stepsToFix.length === 0 ? null : (
        <section className={styles.issues} aria-labelledby="sell-preview-missing">
          <h3 id="sell-preview-missing" className={styles.sectionTitle}>
            {t('sell.preview.missing_title')}
          </h3>
          <ul className={styles.issueList}>
            {stepsToFix.map((step) => (
              <li key={step}>
                <Button
                  inline
                  variant="secondary"
                  onClick={() => {
                    onGoTo(step);
                  }}
                >
                  {t('sell.preview.fix', { step: t(`sell.step.${step}`) })}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {publish === null ? null : (
        <div className={styles.stack}>
          {publish.error === null ? null : (
            <Notice tone="error">
              {translateError({ key: publish.error, retryAt: publish.retryAt ?? null })}
            </Notice>
          )}
          <p className={styles.small}>{t('sell.publish.terms')}</p>
          <Button busy={publish.busy} onClick={publish.onPublish}>
            {publish.busy ? t('sell.publish.publishing') : publish.label}
          </Button>
        </div>
      )}
    </div>
  );
}
