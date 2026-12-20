'use client';

import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './ProfileForm.module.css';

/**
 * Picks a profile photo and previews it. The file stays in the browser.
 * TODO(Step 7): upload the photo (presigned URL, EXIF stripped by the API) and save its key as
 * the profile's avatarKey. Until then 'profile.photo_not_saved' is shown under the preview.
 */
export function PhotoPicker() {
  const { t } = useI18n();
  const id = useId();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // The object URL currently shown; revoked when replaced and when the form unmounts.
  const urlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (urlRef.current !== null) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    },
    [],
  );

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cancelling the file dialog keeps the current photo.
    if (file === undefined || !file.type.startsWith('image/')) return;
    if (urlRef.current !== null) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setPreviewUrl(url);
  };

  return (
    <div className={styles.group}>
      <p className={styles.label} id={`${id}-label`}>
        {t('profile.photo_label')}
      </p>
      <div className={styles.photoRow}>
        {previewUrl === null ? (
          <span className={styles.avatar} aria-hidden="true" />
        ) : (
          // A local blob: URL preview; next/image cannot optimise it.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.avatar}
            src={previewUrl}
            alt={t('profile.photo_preview_alt')}
            width={96}
            height={96}
          />
        )}
        <input
          id={id}
          className={styles.fileInput}
          type="file"
          accept="image/*"
          aria-labelledby={`${id}-label ${id}-button`}
          onChange={onChange}
        />
        <label htmlFor={id} id={`${id}-button`} className={styles.fileLabel}>
          {previewUrl === null ? t('profile.photo_choose') : t('profile.photo_change')}
        </label>
      </div>
      {previewUrl === null ? null : <p className={styles.hint}>{t('profile.photo_not_saved')}</p>}
    </div>
  );
}
