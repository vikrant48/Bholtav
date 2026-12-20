'use client';

import { MediaUploadError, uploadImage } from '@bholtav/api-client';
import { createMediaUploadSchema } from '@bholtav/validation';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/Button';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './ProfileForm.module.css';

/** What the picker hands to the form: a new photo's media ID, null (removed) or unchanged. */
export type AvatarChange = string | null | undefined;

export interface PhotoPickerProps {
  /** The saved photo, if any. */
  initialUrl: string | null;
  onChange: (change: AvatarChange) => void;
  /** True while a photo is uploading (the form waits before saving). */
  onBusyChange: (busy: boolean) => void;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'ready' }
  | { kind: 'removed' }
  | { kind: 'error'; code: string };

/**
 * Picks a profile photo, shows it, and uploads it straight away. The server checks the real file
 * type, removes EXIF/GPS data and makes the sizes; the form then saves the photo's media ID.
 */
export function PhotoPicker({ initialUrl, onChange, onBusyChange }: PhotoPickerProps) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const id = useId();
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialUrl);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  // The object URL currently shown; revoked when replaced and when the form unmounts.
  const urlRef = useRef<string | null>(null);
  // Only the latest pick may report back (an older upload can finish later).
  const uploadRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      uploadRef.current?.abort();
      if (urlRef.current !== null) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    },
    [],
  );

  const show = (url: string | null) => {
    if (urlRef.current !== null) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url !== null && url.startsWith('blob:') ? url : null;
    setPreviewUrl(url);
  };

  const upload = async (file: File) => {
    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    setStatus({ kind: 'uploading' });
    onBusyChange(true);
    try {
      const media = await uploadImage({
        client,
        purpose: 'avatar',
        file: {
          contentType: file.type,
          byteSize: file.size,
          append: (form, name) => {
            form.append(name, file);
          },
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStatus({ kind: 'ready' });
      onChange(media.id);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStatus({
        kind: 'error',
        code: error instanceof MediaUploadError ? error.code : 'common.error.network',
      });
      onChange(undefined);
    } finally {
      if (uploadRef.current === controller) {
        uploadRef.current = null;
        onBusyChange(false);
      }
    }
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cancelling the file dialog keeps the current photo.
    if (file === undefined) return;
    event.target.value = '';
    const checked = createMediaUploadSchema.safeParse({
      purpose: 'avatar',
      contentType: file.type,
      byteSize: file.size,
    });
    if (!checked.success) {
      setStatus({
        kind: 'error',
        code: checked.error.issues[0]?.message ?? 'validation.media.type_not_allowed',
      });
      return;
    }
    show(URL.createObjectURL(file));
    void upload(file);
  };

  const remove = () => {
    if (uploadRef.current !== null) {
      uploadRef.current.abort();
      uploadRef.current = null;
      onBusyChange(false);
    }
    show(null);
    setStatus({ kind: 'removed' });
    onChange(initialUrl === null ? undefined : null);
  };

  const message =
    status.kind === 'uploading'
      ? t('profile.photo_uploading')
      : status.kind === 'ready'
        ? t('profile.photo_ready')
        : status.kind === 'removed' && initialUrl !== null
          ? t('profile.photo_removed')
          : status.kind === 'error'
            ? translateCode(status.code)
            : null;

  return (
    <div className={styles.group}>
      <p className={styles.label} id={`${id}-label`}>
        {t('profile.photo_label')}
      </p>
      <div className={styles.photoRow}>
        {previewUrl === null ? (
          <span className={styles.avatar} aria-hidden="true" />
        ) : (
          // A local blob: URL or an already processed image; next/image adds nothing here.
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
          accept="image/jpeg,image/png,image/webp"
          aria-labelledby={`${id}-label ${id}-button`}
          onChange={onFile}
        />
        <label htmlFor={id} id={`${id}-button`} className={styles.fileLabel}>
          {previewUrl === null ? t('profile.photo_choose') : t('profile.photo_change')}
        </label>
        {previewUrl === null ? null : (
          <Button type="button" variant="ghost" onClick={remove}>
            {t('profile.photo_remove')}
          </Button>
        )}
      </div>
      {message === null ? null : (
        <p
          className={status.kind === 'error' ? styles.error : styles.hint}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          {message}
        </p>
      )}
    </div>
  );
}
