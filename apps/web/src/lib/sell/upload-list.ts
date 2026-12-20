import { MediaUploadError, type Media } from '@bholtav/api-client';

/**
 * - `waiting`: queued until an upload slot is free;
 * - `uploading`: the file is being sent (`progress` 0–1);
 * - `processing`: sent; the server is checking and converting it;
 * - `ready`: processed (`media` is set);
 * - `failed`: see `errorKey`; `canRetry` when the file is still here to send again.
 */
export type UploadStatus = 'waiting' | 'uploading' | 'processing' | 'ready' | 'failed';

export interface UploadItem<M> {
  /** Stable key for React and the list's methods (not the media ID). */
  readonly key: string;
  readonly status: UploadStatus;
  /** Fraction of the file sent, 0–1. */
  readonly progress: number;
  readonly media: Media | null;
  /** Local `blob:` preview or the processed thumbnail. */
  readonly previewUrl: string | null;
  readonly errorKey: string | null;
  readonly canRetry: boolean;
  /** Whatever the caller keeps with the file (e.g. the video clip). */
  readonly meta: M;
}

export interface UploadContext {
  readonly onProgress: (fraction: number) => void;
  readonly signal: AbortSignal;
}

/** Uploads one file and resolves with the processed media (or throws). */
export type Uploader<M> = (source: Blob, meta: M, context: UploadContext) => Promise<Media>;

export interface InitialUpload<M> {
  readonly media: Media;
  readonly previewUrl: string | null;
  readonly meta: M;
}

export interface UploadListOptions<M> {
  readonly upload: Uploader<M>;
  /** Files sent at the same time. Default 2. */
  readonly concurrency?: number;
  /** Media the listing already has. */
  readonly initial?: readonly InitialUpload<M>[];
  /** Releases a `blob:` preview URL (default URL.revokeObjectURL). */
  readonly revokeUrl?: (url: string) => void;
}

/** The message key of an upload error. */
export function uploadErrorKey(error: unknown): string {
  return error instanceof MediaUploadError ? error.code : 'common.error.unexpected';
}

function statusOfMedia(media: Media): UploadStatus {
  if (media.status === 'ready') return 'ready';
  if (media.status === 'failed' || media.status === 'deleted') return 'failed';
  return 'processing';
}

let nextKey = 0;
function newKey(): string {
  nextKey += 1;
  return `upload-${String(nextKey)}`;
}

/**
 * The photos (or the video) of the listing being edited, in display order, with their uploads.
 * Each added file is uploaded straight away (a few at a time), with progress, and can be retried,
 * removed (aborting its upload), moved or replaced (e.g. by a cropped copy, uploaded as new
 * media). Framework-free; `useUploadList` connects it to React.
 */
export class UploadList<M> {
  private items: readonly UploadItem<M>[];
  private readonly sources = new Map<string, Blob>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();
  private active = 0;

  constructor(private readonly options: UploadListOptions<M>) {
    this.items = (options.initial ?? []).map(({ media, previewUrl, meta }) => ({
      key: newKey(),
      status: statusOfMedia(media),
      progress: 1,
      media,
      previewUrl,
      errorKey:
        statusOfMedia(media) === 'failed'
          ? (media.failureReason ?? 'validation.listing.media_unavailable')
          : null,
      canRetry: false,
      meta,
    }));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): readonly UploadItem<M>[] => this.items;

  /** Media IDs to save, in display order: processed items, and earlier ones still processing. */
  mediaIds(): string[] {
    return this.items
      .filter((item) => item.media !== null && item.status !== 'failed')
      .map((item) => (item.media as Media).id);
  }

  /** True while a file is waiting, being sent or being processed after an upload here. */
  get busy(): boolean {
    return this.items.some(
      (item) =>
        item.status === 'waiting' ||
        item.status === 'uploading' ||
        (item.status === 'processing' && item.media === null),
    );
  }

  /** Adds a file at the end and starts its upload. Returns its key. */
  add(source: Blob, meta: M, previewUrl: string | null): string {
    const item = this.newItem(source, meta, previewUrl);
    this.items = [...this.items, item];
    this.emit();
    this.pump();
    return item.key;
  }

  /** Puts a new file in the place of an item (removing the old one) and uploads it. */
  replace(key: string, source: Blob, meta: M, previewUrl: string | null): string | null {
    const index = this.items.findIndex((item) => item.key === key);
    if (index < 0) return null;
    this.release(key);
    const item = this.newItem(source, meta, previewUrl);
    this.items = this.items.map((current, i) => (i === index ? item : current));
    this.emit();
    this.pump();
    return item.key;
  }

  /** Sends a failed file again. */
  retry(key: string): void {
    const item = this.find(key);
    if (item?.status !== 'failed' || !this.sources.has(key)) return;
    this.update(key, { status: 'waiting', progress: 0, errorKey: null, canRetry: false });
    this.pump();
  }

  /** Removes an item (aborting its upload). */
  remove(key: string): void {
    if (this.find(key) === undefined) return;
    this.release(key);
    this.items = this.items.filter((item) => item.key !== key);
    this.emit();
  }

  /** Moves an item by `delta` places (e.g. -1 = one to the left). */
  move(key: string, delta: number): void {
    const from = this.items.findIndex((item) => item.key === key);
    if (from < 0) return;
    this.moveTo(key, Math.min(Math.max(from + delta, 0), this.items.length - 1));
  }

  /** Moves an item to `index` (0 = first, e.g. the cover photo). */
  moveTo(key: string, index: number): void {
    const from = this.items.findIndex((item) => item.key === key);
    const item = this.items[from];
    if (item === undefined || from === index || index < 0 || index >= this.items.length) return;
    const items = this.items.filter((current) => current.key !== key);
    items.splice(index, 0, item);
    this.items = items;
    this.emit();
  }

  /**
   * Aborts every upload and releases the previews (when the wizard closes). Failed items keep no
   * file to retry. The list stays usable, so a remounted component can keep working with it.
   */
  dispose(): void {
    for (const item of this.items) this.release(item.key);
    this.items = this.items.map((item) =>
      item.media === null ? { ...item, status: 'failed', canRetry: false } : item,
    );
    this.emit();
  }

  // ── Internals ─────────────────────────────────────────────────────────

  private newItem(source: Blob, meta: M, previewUrl: string | null): UploadItem<M> {
    const key = newKey();
    this.sources.set(key, source);
    return {
      key,
      status: 'waiting',
      progress: 0,
      media: null,
      previewUrl,
      errorKey: null,
      canRetry: false,
      meta,
    };
  }

  private find(key: string): UploadItem<M> | undefined {
    return this.items.find((item) => item.key === key);
  }

  private update(key: string, changes: Partial<UploadItem<M>>): void {
    this.items = this.items.map((item) => (item.key === key ? { ...item, ...changes } : item));
    this.emit();
  }

  private release(key: string): void {
    this.controllers.get(key)?.abort();
    this.controllers.delete(key);
    this.sources.delete(key);
    const url = this.find(key)?.previewUrl;
    if (url?.startsWith('blob:') === true) {
      const revoke =
        this.options.revokeUrl ??
        ((value: string) => {
          URL.revokeObjectURL(value);
        });
      revoke(url);
    }
  }

  private pump(): void {
    const concurrency = this.options.concurrency ?? 2;
    for (const item of this.items) {
      if (this.active >= concurrency) return;
      if (item.status === 'waiting') this.start(item);
    }
  }

  private start(item: UploadItem<M>): void {
    const source = this.sources.get(item.key);
    if (source === undefined) return;
    const { key } = item;
    const controller = new AbortController();
    this.controllers.set(key, controller);
    this.active += 1;
    this.update(key, { status: 'uploading', progress: 0, errorKey: null, canRetry: false });
    const current = () => !controller.signal.aborted && this.controllers.get(key) === controller;
    void this.options
      .upload(source, item.meta, {
        signal: controller.signal,
        onProgress: (fraction) => {
          if (!current()) return;
          const progress = Math.min(Math.max(fraction, 0), 1);
          this.update(key, progress >= 1 ? { status: 'processing', progress } : { progress });
        },
      })
      .then(
        (media) => {
          if (!current()) return;
          this.update(key, { status: 'ready', progress: 1, media });
        },
        (error: unknown) => {
          if (!current()) return;
          this.update(key, {
            status: 'failed',
            errorKey: uploadErrorKey(error),
            canRetry: this.sources.has(key),
          });
        },
      )
      .finally(() => {
        if (this.controllers.get(key) === controller) this.controllers.delete(key);
        this.active -= 1;
        this.pump();
      });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
