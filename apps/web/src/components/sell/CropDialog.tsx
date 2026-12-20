'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { useI18n } from '@/lib/i18n/I18nProvider';
import {
  applyRotation,
  aspectRatio,
  CROP_ASPECTS,
  cropPercent,
  fitAspect,
  isFullCrop,
  loadImage,
  moveCrop,
  nudgeCrop,
  renderCrop,
  resizeCrop,
  rotateClockwise,
  rotatedSize,
  type CropAspect,
  type CropHandle,
  type CropRect,
  type Rotation,
  type Size,
} from '@/lib/sell/crop';
import styles from './Sell.module.css';

/** Longest side of the on-screen preview canvas. */
const PREVIEW_SIDE = 520;

const ASPECT_LABEL = {
  free: 'sell.crop.aspect_free',
  square: 'sell.crop.aspect_square',
  '4:3': 'sell.crop.aspect_4_3',
} as const;

const HANDLE_CLASS: Record<CropHandle, string | undefined> = {
  nw: styles.handleNw,
  ne: styles.handleNe,
  sw: styles.handleSw,
  se: styles.handleSe,
};

export interface CropDialogProps {
  file: Blob;
  /** "Photo 2 of 5" when several photos were picked. */
  position: { current: number; total: number } | null;
  /** The photo to upload: the cropped JPEG, or the original file when nothing was changed. */
  onApply: (photo: Blob) => void;
  /** Leave this photo out. */
  onSkip: () => void;
  /** Add this and every remaining photo without cropping (shown with several photos). */
  onUseRest?: () => void;
}

type Loaded =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; image: HTMLImageElement; size: Size };

interface Drag {
  pointerId: number;
  handle: CropHandle | 'move';
  startX: number;
  startY: number;
  startRect: CropRect;
  /** Image pixels per screen pixel. */
  scale: number;
}

/**
 * Crop and rotate one photo before it is uploaded: a box over the photo that can be dragged and
 * resized by pointer (mouse, touch, pen) or keyboard, aspect presets (free, 1:1, 4:3) and quarter
 * turns. The result is drawn on a canvas and encoded as JPEG (a canvas never copies EXIF/GPS).
 */
export function CropDialog({ file, position, onApply, onSkip, onUseRest }: CropDialogProps) {
  const { t } = useI18n();
  const id = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [rotation, setRotation] = useState<Rotation>(0);
  const [aspect, setAspect] = useState<CropAspect>('free');
  const [rect, setRect] = useState<CropRect | null>(null);
  const [busy, setBusy] = useState(false);

  // Move focus into the dialog; give it back when the dialog closes.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      previous?.focus();
    };
  }, []);

  // Decode the photo (each new file gets a fresh dialog: the parent keys it by file).
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    loadImage(file).then(
      (result) => {
        url = result.url;
        if (!active) {
          URL.revokeObjectURL(result.url);
          return;
        }
        const size = { width: result.image.naturalWidth, height: result.image.naturalHeight };
        setLoaded({ status: 'ready', image: result.image, size });
        setRect(fitAspect(null, size));
      },
      () => {
        if (active) setLoaded({ status: 'failed' });
      },
    );
    return () => {
      active = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [file]);

  const bounds = loaded.status === 'ready' ? rotatedSize(loaded.size, rotation) : null;

  // Draw the rotated photo on the preview canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (loaded.status !== 'ready' || canvas === null) return;
    const shown = rotatedSize(loaded.size, rotation);
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(shown.width, shown.height));
    canvas.width = Math.max(1, Math.round(shown.width * scale));
    canvas.height = Math.max(1, Math.round(shown.height * scale));
    const context = canvas.getContext('2d');
    if (context === null) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.scale(scale, scale);
    applyRotation(context, loaded.size, rotation);
    context.drawImage(loaded.image, 0, 0, loaded.size.width, loaded.size.height);
  }, [loaded, rotation]);

  const ratio = aspectRatio(aspect);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, handle: CropHandle | 'move') => {
    const canvas = canvasRef.current;
    if (rect === null || bounds === null || canvas === null) return;
    event.preventDefault();
    event.stopPropagation();
    boxRef.current?.focus();
    const shownWidth = canvas.getBoundingClientRect().width || canvas.width;
    dragRef.current = {
      pointerId: event.pointerId,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      startRect: rect,
      scale: bounds.width / shownWidth,
    };
    boxRef.current?.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId || bounds === null) return;
    const dx = (event.clientX - drag.startX) * drag.scale;
    const dy = (event.clientY - drag.startY) * drag.scale;
    setRect(
      drag.handle === 'move'
        ? moveCrop(drag.startRect, dx, dy, bounds)
        : resizeCrop(drag.startRect, drag.handle, dx, dy, bounds, ratio),
    );
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (boxRef.current?.hasPointerCapture(event.pointerId) === true) {
      boxRef.current.releasePointerCapture(event.pointerId);
    }
  };

  const onBoxKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (rect === null || bounds === null) return;
    const next = nudgeCrop(rect, event.key, event.shiftKey, bounds, ratio);
    if (next === null) return;
    event.preventDefault();
    setRect(next);
  };

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      onSkip();
    }
  };

  const chooseAspect = (next: CropAspect) => {
    setAspect(next);
    if (bounds === null || rect === null) return;
    setRect(
      fitAspect(aspectRatio(next), bounds, {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
      }),
    );
  };

  const rotate = () => {
    if (loaded.status !== 'ready') return;
    const next = rotateClockwise(rotation);
    setRotation(next);
    setRect(fitAspect(ratio, rotatedSize(loaded.size, next)));
  };

  const reset = () => {
    if (loaded.status !== 'ready') return;
    setRotation(0);
    setAspect('free');
    setRect(fitAspect(null, loaded.size));
  };

  const apply = async () => {
    if (loaded.status !== 'ready' || rect === null || bounds === null) {
      onApply(file);
      return;
    }
    // Nothing changed: upload the original (no quality lost to re-encoding).
    if (rotation === 0 && isFullCrop(rect, bounds)) {
      onApply(file);
      return;
    }
    setBusy(true);
    try {
      onApply(await renderCrop(loaded.image, loaded.size, rotation, rect));
    } catch {
      onApply(file);
    } finally {
      setBusy(false);
    }
  };

  const percent = rect !== null && bounds !== null ? cropPercent(rect, bounds) : null;

  return (
    <div className={styles.backdrop}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className={styles.dialog}
        onKeyDown={onDialogKeyDown}
      >
        <h2 id={`${id}-title`} className={styles.dialogTitle}>
          {t('sell.crop.title')}
        </h2>
        {position === null ? null : (
          <p className={styles.small}>{t('sell.crop.progress', position)}</p>
        )}

        {loaded.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
        {loaded.status === 'failed' ? <Notice>{t('sell.crop.unavailable')}</Notice> : null}
        {loaded.status === 'ready' ? (
          <>
            <div className={styles.cropStage}>
              <canvas ref={canvasRef} className={styles.cropCanvas} aria-hidden="true" />
              {percent === null ? null : (
                <div
                  ref={boxRef}
                  className={styles.cropBox}
                  style={{
                    left: `${String(percent.left)}%`,
                    top: `${String(percent.top)}%`,
                    width: `${String(percent.width)}%`,
                    height: `${String(percent.height)}%`,
                  }}
                  role="group"
                  tabIndex={0}
                  aria-label={t('sell.crop.area_label')}
                  aria-describedby={`${id}-keys`}
                  onKeyDown={onBoxKeyDown}
                  onPointerDown={(event) => {
                    onPointerDown(event, 'move');
                  }}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerEnd}
                  onPointerCancel={onPointerEnd}
                >
                  {(['nw', 'ne', 'sw', 'se'] as const).map((handle) => (
                    <span
                      key={handle}
                      aria-hidden="true"
                      className={[styles.cropHandle, HANDLE_CLASS[handle]].join(' ')}
                      onPointerDown={(event) => {
                        onPointerDown(event, handle);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            <p id={`${id}-keys`} className={styles.small}>
              {t('sell.crop.keyboard_hint')}
            </p>
            <fieldset className={styles.segmented}>
              <legend className={styles.label}>{t('sell.crop.aspect')}</legend>
              {CROP_ASPECTS.map((option) => (
                <Button
                  key={option}
                  inline
                  variant={aspect === option ? 'primary' : 'secondary'}
                  aria-pressed={aspect === option}
                  onClick={() => {
                    chooseAspect(option);
                  }}
                >
                  {t(ASPECT_LABEL[option])}
                </Button>
              ))}
            </fieldset>
            <div className={styles.row}>
              <Button inline variant="secondary" onClick={rotate}>
                {t('sell.crop.rotate')}
              </Button>
              <Button inline variant="ghost" onClick={reset}>
                {t('sell.crop.reset')}
              </Button>
            </div>
          </>
        ) : null}

        <div className={styles.stack}>
          <Button
            busy={busy}
            disabled={loaded.status === 'loading'}
            onClick={() => {
              void apply();
            }}
          >
            {t('sell.crop.apply')}
          </Button>
          {onUseRest === undefined ? null : (
            <Button variant="secondary" disabled={busy} onClick={onUseRest}>
              {t('sell.crop.use_rest')}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={onSkip}>
            {t('sell.crop.skip')}
          </Button>
        </div>
      </div>
    </div>
  );
}
