'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { useI18n } from '@/lib/i18n/I18nProvider';

const HLS_TYPE = 'application/vnd.apple.mpegurl';

export interface ProductVideoProps {
  /** HLS playlist (Mux). */
  streamUrl: string;
  /** Poster image. */
  thumbnailUrl: string;
  title: string;
}

/**
 * The listing's 5–10 s video. Safari (and other browsers with native HLS) play the playlist
 * directly; elsewhere hls.js is loaded on demand, only on pages with a video.
 */
export function ProductVideo({ streamUrl, thumbnailUrl, title }: ProductVideoProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    if (video.canPlayType(HLS_TYPE) !== '') {
      video.src = streamUrl;
      return;
    }
    let cancelled = false;
    let destroy: (() => void) | null = null;
    import('hls.js').then(
      ({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) {
          setFailed(true);
          return;
        }
        const hls = new Hls({ capLevelToPlayerSize: true });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) setFailed(true);
        });
        hls.loadSource(streamUrl);
        hls.attachMedia(video);
        destroy = () => {
          hls.destroy();
        };
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [streamUrl]);

  return (
    <div>
      <video
        ref={videoRef}
        className={styles.video}
        poster={thumbnailUrl}
        controls
        playsInline
        muted
        preload="none"
        aria-label={`${t('product.video')}: ${title}`}
      />
      {failed ? <p className={styles.small}>{t('product.video.unsupported')}</p> : null}
    </div>
  );
}
