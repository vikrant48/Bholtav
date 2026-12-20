'use client';

import {
  clampVideoClip,
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
  type VideoClip,
} from '@bholtav/validation';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatClipTime } from '@/lib/sell/video';
import styles from './Sell.module.css';

export interface VideoTrimmerProps {
  /** Object URL of the picked video. */
  url: string;
  durationSeconds: number;
  clip: VideoClip;
  onChange: (clip: VideoClip) => void;
}

/**
 * Picks the 5–10 second part buyers will see: a muted preview that loops the chosen window, a
 * start slider and a length slider (both keyboard operable range inputs).
 */
export function VideoTrimmer({ url, durationSeconds, clip, onChange }: VideoTrimmerProps) {
  const { t } = useI18n();
  const id = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const clipRef = useRef(clip);

  // Loop inside the window; jump to its start whenever it changes.
  useEffect(() => {
    clipRef.current = clip;
    const video = videoRef.current;
    if (video === null) return;
    if (video.currentTime < clip.startSeconds || video.currentTime >= clip.endSeconds) {
      video.currentTime = clip.startSeconds;
    }
  }, [clip]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    const onTime = () => {
      const window = clipRef.current;
      if (video.currentTime >= window.endSeconds || video.currentTime < window.startSeconds) {
        video.currentTime = window.startSeconds;
      }
    };
    const onPlay = () => {
      setPlaying(true);
    };
    const onPause = () => {
      setPlaying(false);
    };
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    return () => {
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
    };
  }, []);

  const length = clip.endSeconds - clip.startSeconds;
  const maxLength = Math.min(MAX_VIDEO_SECONDS, durationSeconds);
  const maxStart = Math.max(durationSeconds - length, 0);
  const update = (startSeconds: number, seconds: number) => {
    const next = clampVideoClip(
      { startSeconds, endSeconds: startSeconds + seconds },
      durationSeconds,
    );
    if (next !== null) onChange(next);
  };

  const toggle = () => {
    const video = videoRef.current;
    if (video === null) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };

  return (
    <div className={styles.stack}>
      <h3 className={styles.sectionTitle}>{t('sell.video.trim_title')}</h3>
      <p className={styles.small}>{t('sell.video.trim_hint')}</p>
      <video
        ref={videoRef}
        className={styles.video}
        src={url}
        muted
        playsInline
        preload="metadata"
        aria-label={t('sell.video.preview_label')}
      />
      <div className={styles.row}>
        <Button inline variant="secondary" onClick={toggle} aria-pressed={playing}>
          {playing ? t('sell.video.pause') : t('sell.video.play_clip')}
        </Button>
        <p className={styles.progressText} aria-live="polite">
          {t('sell.video.window', {
            start: formatClipTime(clip.startSeconds),
            end: formatClipTime(clip.endSeconds),
          })}
        </p>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-start`}>
          {`${t('sell.video.start')}: ${formatClipTime(clip.startSeconds)}`}
        </label>
        <input
          id={`${id}-start`}
          className={styles.range}
          type="range"
          min={0}
          max={maxStart}
          step={0.1}
          value={clip.startSeconds}
          disabled={maxStart <= 0}
          aria-valuetext={formatClipTime(clip.startSeconds)}
          onChange={(event) => {
            update(Number(event.target.value), length);
          }}
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-length`}>
          {`${t('sell.video.length')}: ${t('sell.video.seconds', { seconds: length.toFixed(1) })}`}
        </label>
        <input
          id={`${id}-length`}
          className={styles.range}
          type="range"
          min={MIN_VIDEO_SECONDS}
          max={maxLength}
          step={0.1}
          value={length}
          disabled={maxLength <= MIN_VIDEO_SECONDS}
          aria-valuetext={t('sell.video.seconds', { seconds: length.toFixed(1) })}
          onChange={(event) => {
            update(clip.startSeconds, Number(event.target.value));
          }}
        />
      </div>
    </div>
  );
}
