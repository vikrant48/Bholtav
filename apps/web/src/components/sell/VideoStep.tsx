'use client';

import {
  createMediaUploadSchema,
  defaultVideoClip,
  needsVideoClip,
  sourceVideoDurationProblem,
  type VideoClip,
} from '@bholtav/validation';
import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { useI18n } from '@/lib/i18n/I18nProvider';
import type { UploadItem, UploadList } from '@/lib/sell/upload-list';
import type { VideoMeta } from '@/lib/sell/uploaders';
import { readVideoDuration } from '@/lib/sell/video';
import { UploadStatusLine } from './UploadStatusLine';
import { VideoTrimmer } from './VideoTrimmer';
import styles from './Sell.module.css';

/** File types the video picker offers (the API's video types). */
export const VIDEO_ACCEPT = 'video/mp4,video/quicktime,video/webm';

export interface VideoStepProps {
  list: UploadList<VideoMeta>;
  items: readonly UploadItem<VideoMeta>[];
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
  /** Reads a video's length (tests pass a fake; default: a hidden <video> element). */
  readDuration?: (file: Blob) => Promise<number | null>;
}

interface Picked {
  file: File;
  url: string;
  durationSeconds: number;
  clip: VideoClip;
}

/** Step 4: record or pick a video, choose 5–10 seconds of it, upload it and wait for Mux. */
export function VideoStep({
  list,
  items,
  errors,
  readOnly,
  readDuration = readVideoDuration,
}: VideoStepProps) {
  const { t, translateCode } = useI18n();
  const id = useId();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [reading, setReading] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const item = items[0] ?? null;

  // Release the preview of a picked video when it is replaced or the step closes.
  useEffect(() => {
    if (picked === null) return;
    return () => {
      URL.revokeObjectURL(picked.url);
    };
  }, [picked]);

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    setPickError(null);
    const checked = createMediaUploadSchema.safeParse({
      purpose: 'listing_video',
      contentType: file.type,
      byteSize: file.size,
    });
    if (!checked.success) {
      setPickError(checked.error.issues[0]?.message ?? 'validation.media.type_not_allowed');
      return;
    }
    setReading(true);
    const duration = await readDuration(file);
    setReading(false);
    if (duration === null) {
      setPickError('sell.video.unreadable');
      return;
    }
    const problem = sourceVideoDurationProblem(duration);
    const clip = defaultVideoClip(duration);
    if (problem !== null || clip === null) {
      setPickError(problem === 'too_long' ? 'sell.video.too_long' : 'sell.video.too_short');
      return;
    }
    setPicked({ file, url: URL.createObjectURL(file), durationSeconds: duration, clip });
  };

  const applyClip = () => {
    if (picked === null) return;
    const meta: VideoMeta = {
      clip: needsVideoClip(picked.clip, picked.durationSeconds) ? picked.clip : null,
    };
    if (item === null) list.add(picked.file, meta, null);
    else list.replace(item.key, picked.file, meta, null);
    setPicked(null);
  };

  const pickers = readOnly ? null : (
    <div className={styles.row}>
      <input
        id={`${id}-record`}
        className={styles.fileInput}
        type="file"
        accept={VIDEO_ACCEPT}
        capture="environment"
        onChange={(event) => {
          void onFile(event);
        }}
      />
      <label htmlFor={`${id}-record`} className={styles.fileLabel}>
        {t('sell.video.record')}
      </label>
      <input
        id={`${id}-pick`}
        className={styles.fileInput}
        type="file"
        accept={VIDEO_ACCEPT}
        onChange={(event) => {
          void onFile(event);
        }}
      />
      <label htmlFor={`${id}-pick`} className={styles.fileLabel}>
        {item === null ? t('sell.video.pick') : t('sell.video.replace')}
      </label>
    </div>
  );

  const thumbnailUrl = item?.media?.video?.thumbnailUrl ?? null;
  const fieldError = errors.videoId;

  return (
    <div className={styles.stack}>
      <p className={styles.small}>{t('sell.video.requirement')}</p>
      {pickError === null ? null : <Notice tone="error">{translateCode(pickError)}</Notice>}
      {fieldError === undefined ? null : <Notice tone="error">{translateCode(fieldError)}</Notice>}
      {reading ? <p role="status">{t('sell.video.reading')}</p> : null}

      {picked === null ? null : (
        <div className={styles.stack}>
          <VideoTrimmer
            url={picked.url}
            durationSeconds={picked.durationSeconds}
            clip={picked.clip}
            onChange={(clip) => {
              setPicked({ ...picked, clip });
            }}
          />
          <Button onClick={applyClip}>{t('sell.video.use_clip')}</Button>
          <Button
            variant="ghost"
            onClick={() => {
              setPicked(null);
            }}
          >
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {picked !== null || item === null ? null : (
        <div className={styles.stack}>
          {item.status === 'ready' && thumbnailUrl !== null ? (
            // Mux thumbnail of the processed clip.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.thumbnail} src={thumbnailUrl} alt={t('sell.video.thumbnail')} />
          ) : null}
          <UploadStatusLine
            item={item}
            onRetry={() => {
              list.retry(item.key);
            }}
          />
          {item.status === 'processing' ? (
            <p className={styles.small}>{t('sell.video.processing')}</p>
          ) : null}
          {item.status === 'ready' ? <Notice tone="success">{t('sell.video.ready')}</Notice> : null}
          {item.status === 'failed' ? <Notice tone="error">{t('sell.video.failed')}</Notice> : null}
          {readOnly ? null : (
            <Button
              variant="ghost"
              onClick={() => {
                list.remove(item.key);
              }}
            >
              {t('sell.video.remove')}
            </Button>
          )}
        </div>
      )}

      {picked === null ? pickers : null}
    </div>
  );
}
