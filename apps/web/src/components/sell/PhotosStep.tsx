'use client';

import { createMediaUploadSchema, SELL_PHOTO_LIMITS } from '@bholtav/validation';
import { useId, useState, type ChangeEvent } from 'react';
import { Notice } from '@/components/Notice';
import { useI18n } from '@/lib/i18n/I18nProvider';
import type { UploadItem, UploadList } from '@/lib/sell/upload-list';
import { CropDialog } from './CropDialog';
import { UploadStatusLine } from './UploadStatusLine';
import styles from './Sell.module.css';

/** File types the photo picker offers (the API's image types). */
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

export interface PhotosStepProps {
  list: UploadList<null>;
  items: readonly UploadItem<null>[];
  /** Message key per field path (`photoIds`, `photoIds.2`). */
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
}

interface CropJob {
  /** Files still to crop, the current one first. */
  files: readonly File[];
  total: number;
  /** Set when an uploaded photo is cropped again (it is replaced by a new upload). */
  replaceKey: string | null;
  /** Tells jobs apart (keys the dialog so every photo starts fresh). */
  seq: number;
}

let jobSeq = 0;
function nextJobSeq(): number {
  jobSeq += 1;
  return jobSeq;
}

/** Step 3: 3–10 photos, uploaded straight away; reorder, cover, crop, remove. */
export function PhotosStep({ list, items, errors, readOnly }: PhotosStepProps) {
  const { t, translateCode } = useI18n();
  const id = useId();
  const [job, setJob] = useState<CropJob | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const room = SELL_PHOTO_LIMITS.max - items.length;
  const full = room <= 0;

  const upload = (photo: Blob, replaceKey: string | null) => {
    const checked = createMediaUploadSchema.safeParse({
      purpose: 'listing_photo',
      contentType: photo.type,
      byteSize: photo.size,
    });
    if (!checked.success) {
      setPickError(checked.error.issues[0]?.message ?? 'validation.media.type_not_allowed');
      return;
    }
    const previewUrl = URL.createObjectURL(photo);
    if (replaceKey === null) list.add(photo, null, previewUrl);
    else list.replace(replaceKey, photo, null, previewUrl);
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (picked.length === 0) return;
    setPickError(picked.length > room ? 'sell.photos.limit_reached' : null);
    const files = picked.slice(0, Math.max(room, 0));
    if (files.length > 0)
      setJob({ files, total: files.length, replaceKey: null, seq: nextJobSeq() });
  };

  const next = () => {
    setJob((current) => {
      if (current === null || current.files.length <= 1) return null;
      return { ...current, files: current.files.slice(1) };
    });
  };

  const recrop = async (item: UploadItem<null>) => {
    if (item.previewUrl === null) return;
    try {
      const blob = await (await fetch(item.previewUrl)).blob();
      const file = new File([blob], 'photo.jpg', { type: blob.type });
      setJob({ files: [file], total: 1, replaceKey: item.key, seq: nextJobSeq() });
    } catch {
      setPickError('sell.photos.unreadable');
    }
  };

  const current = job?.files[0];
  const busy = items.some((item) => item.status === 'waiting' || item.status === 'uploading');
  const missing = Math.max(SELL_PHOTO_LIMITS.min - items.length, 0);
  const listError = errors.photoIds;

  return (
    <div className={styles.stack}>
      <p className={styles.small}>{t('sell.photos.tips')}</p>

      {readOnly ? null : (
        <div className={styles.row}>
          <input
            id={`${id}-gallery`}
            className={styles.fileInput}
            type="file"
            multiple
            accept={PHOTO_ACCEPT}
            disabled={full}
            onChange={onFiles}
          />
          <label htmlFor={`${id}-gallery`} className={styles.fileLabel} aria-disabled={full}>
            {t('sell.photos.choose')}
          </label>
          <input
            id={`${id}-camera`}
            className={styles.fileInput}
            type="file"
            accept={PHOTO_ACCEPT}
            capture="environment"
            disabled={full}
            onChange={onFiles}
          />
          <label htmlFor={`${id}-camera`} className={styles.fileLabel} aria-disabled={full}>
            {t('sell.photos.take')}
          </label>
        </div>
      )}

      <p className={styles.progressText} aria-live="polite">
        {t('sell.photos.count', { count: items.length, max: SELL_PHOTO_LIMITS.max })}
        {missing > 0 ? ` · ${t('sell.photos.need_more', { count: missing })}` : ''}
      </p>
      {full && !readOnly ? <Notice>{t('sell.photos.limit_reached')}</Notice> : null}
      {pickError === null ? null : <Notice tone="error">{translateCode(pickError)}</Notice>}
      {listError === undefined ? null : <Notice tone="error">{translateCode(listError)}</Notice>}
      {busy ? <p className={styles.small}>{t('sell.upload.busy')}</p> : null}

      <ol className={styles.photoGrid}>
        {items.map((item, index) => {
          const label = t('sell.photos.photo_label', { index: index + 1 });
          return (
            <li key={item.key} className={styles.photoTile} aria-label={label}>
              <div className={styles.photoFrame}>
                {item.previewUrl === null ? null : (
                  // Local blob: previews and processed CDN thumbnails; next/image adds nothing here.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.previewUrl} alt={label} />
                )}
                {index === 0 ? (
                  <span className={[styles.badge, styles.coverBadge].join(' ')}>
                    {t('sell.photos.cover')}
                  </span>
                ) : null}
              </div>
              <UploadStatusLine
                item={item}
                onRetry={() => {
                  list.retry(item.key);
                }}
              />
              {readOnly ? null : (
                <div className={styles.tileActions}>
                  <button
                    type="button"
                    className={styles.iconButton}
                    disabled={index === 0}
                    aria-label={`${t('sell.photos.move_left')}: ${label}`}
                    onClick={() => {
                      list.move(item.key, -1);
                    }}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    className={styles.iconButton}
                    disabled={index === items.length - 1}
                    aria-label={`${t('sell.photos.move_right')}: ${label}`}
                    onClick={() => {
                      list.move(item.key, 1);
                    }}
                  >
                    →
                  </button>
                  {index === 0 ? null : (
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={`${t('sell.photos.set_cover')}: ${label}`}
                      onClick={() => {
                        list.moveTo(item.key, 0);
                      }}
                    >
                      {t('sell.photos.set_cover')}
                    </button>
                  )}
                  {item.previewUrl?.startsWith('blob:') === true ? (
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={`${t('sell.photos.crop')}: ${label}`}
                      onClick={() => {
                        void recrop(item);
                      }}
                    >
                      {t('sell.photos.crop')}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={`${t('sell.photos.remove')}: ${label}`}
                    onClick={() => {
                      list.remove(item.key);
                    }}
                  >
                    {t('sell.photos.remove')}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {current === undefined || job === null ? null : (
        <CropDialog
          key={`${String(job.seq)}-${String(job.files.length)}`}
          file={current}
          position={
            job.total > 1 ? { current: job.total - job.files.length + 1, total: job.total } : null
          }
          onApply={(photo) => {
            upload(photo, job.replaceKey);
            next();
          }}
          onSkip={next}
          {...(job.files.length > 1
            ? {
                onUseRest: () => {
                  for (const file of job.files) upload(file, null);
                  setJob(null);
                },
              }
            : {})}
        />
      )}
    </div>
  );
}
