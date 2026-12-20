import { type Media, MediaUploadError, retryUpload } from '@bholtav/api-client';
import {
  clampVideoClip,
  defaultVideoClip,
  needsVideoClip,
  sourceVideoDurationProblem,
  type VideoClip,
} from '@bholtav/validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalVideo } from './local-media';

/** A picked video whose length is known. */
export interface SourceVideo extends LocalVideo {
  readonly durationSeconds: number;
}

/**
 * - `empty`: no video yet (or the listing's video was removed);
 * - `trimming`: a picked video; the seller chooses the 5–10 s clip;
 * - `uploading`: the whole file is being sent (`progress` 0–1);
 * - `processing`: Mux is cutting and encoding the clip;
 * - `ready`: the clip can be shown to buyers;
 * - `failed`: `code` says why; `retriable` tells whether "Retry" can help.
 */
export type VideoState =
  | { readonly kind: 'empty' }
  | { readonly kind: 'trimming'; readonly source: SourceVideo; readonly clip: VideoClip }
  | {
      readonly kind: 'uploading';
      readonly source: SourceVideo;
      readonly clip: VideoClip;
      readonly progress: number;
    }
  | {
      readonly kind: 'processing';
      readonly source: SourceVideo | null;
      readonly clip: VideoClip | null;
      readonly media: Media | null;
    }
  | { readonly kind: 'ready'; readonly media: Media }
  | {
      readonly kind: 'failed';
      readonly source: SourceVideo | null;
      readonly clip: VideoClip | null;
      readonly code: string;
      readonly retriable: boolean;
    };

export type UploadVideo = (
  video: LocalVideo,
  clip: VideoClip | undefined,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<Media>;

export function videoStateOf(media: Media | null): VideoState {
  if (media === null) return { kind: 'empty' };
  switch (media.status) {
    case 'ready':
      return { kind: 'ready', media };
    case 'pending_upload':
    case 'processing':
      return { kind: 'processing', source: null, clip: null, media };
    case 'failed':
    case 'deleted':
      return {
        kind: 'failed',
        source: null,
        clip: null,
        code: media.failureReason ?? 'media.video_failed',
        retriable: false,
      };
  }
}

/** The media the listing should use: a ready clip, or the listing's video while it processes. */
export function videoMediaOf(state: VideoState): Media | null {
  if (state.kind === 'ready') return state.media;
  if (state.kind === 'processing') return state.media;
  return null;
}

export interface VideoUpload {
  state: VideoState;
  busy: boolean;
  /**
   * Takes a picked video: opens trimming with the default clip, or returns why the video cannot
   * be used (`too_short` / `too_long`).
   */
  choose: (video: SourceVideo) => 'too_short' | 'too_long' | null;
  setClip: (clip: VideoClip) => void;
  /** Uploads the picked video with the chosen clip. */
  upload: () => void;
  retry: () => void;
  /** Stops an upload and goes back to trimming. */
  cancel: () => void;
  /** Forgets the picked video (back to the listing's video, or none). */
  clear: () => void;
  reset: (media: Media | null) => void;
}

/** The video step's state: pick → trim → upload (with progress, retries) → processing → ready. */
export function useVideoUpload(options: {
  initial: Media | null;
  /** The listing's video as last loaded (picks up processing → ready). */
  current: Media | null;
  upload: UploadVideo;
}): VideoUpload {
  const [state, setState] = useState<VideoState>(() => videoStateOf(options.initial));
  const controller = useRef<AbortController | null>(null);
  const uploadRef = useRef(options.upload);
  useEffect(() => {
    uploadRef.current = options.upload;
  });

  // The listing's video finished processing (the listing is reloaded while it processes).
  const { current } = options;
  const [syncedWith, setSyncedWith] = useState(current);
  if (syncedWith !== current) {
    setSyncedWith(current);
    setState((previous) =>
      previous.kind === 'processing' &&
      previous.media !== null &&
      current !== null &&
      current.id === previous.media.id &&
      current.status !== previous.media.status
        ? videoStateOf(current)
        : previous,
    );
  }

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const start = useCallback((source: SourceVideo, clip: VideoClip) => {
    controller.current?.abort();
    const running = new AbortController();
    controller.current = running;
    setState({ kind: 'uploading', source, clip, progress: 0 });
    const onProgress = (fraction: number) => {
      if (running.signal.aborted) return;
      const progress = Math.round(fraction * 100) / 100;
      setState((previous) => {
        if (previous.kind === 'uploading' && progress >= 1) {
          return { kind: 'processing', source, clip, media: null };
        }
        if (previous.kind !== 'uploading' || previous.progress === progress) return previous;
        return { ...previous, progress };
      });
    };
    const sendClip = needsVideoClip(clip, source.durationSeconds) ? clip : undefined;
    retryUpload(() => uploadRef.current(source, sendClip, onProgress, running.signal), {
      signal: running.signal,
    }).then(
      (media) => {
        if (running.signal.aborted) return;
        controller.current = null;
        setState({ kind: 'ready', media });
      },
      (error: unknown) => {
        if (running.signal.aborted) return;
        controller.current = null;
        setState({
          kind: 'failed',
          source,
          clip,
          code: error instanceof MediaUploadError ? error.code : 'common.error.unexpected',
          retriable: error instanceof MediaUploadError ? error.retriable : true,
        });
      },
    );
  }, []);

  const stop = () => {
    controller.current?.abort();
    controller.current = null;
  };

  return {
    state,
    // A clip being processed after an upload from here (the listing's own video is not waited for).
    busy: state.kind === 'uploading' || (state.kind === 'processing' && state.source !== null),
    choose: (video) => {
      const problem = sourceVideoDurationProblem(video.durationSeconds);
      if (problem !== null) return problem;
      const clip = defaultVideoClip(video.durationSeconds);
      if (clip === null) return 'too_short';
      stop();
      setState({ kind: 'trimming', source: video, clip });
      return null;
    },
    setClip: (clip) => {
      setState((previous) => {
        if (previous.kind !== 'trimming') return previous;
        const clamped = clampVideoClip(clip, previous.source.durationSeconds);
        return clamped === null ? previous : { ...previous, clip: clamped };
      });
    },
    upload: () => {
      if (state.kind === 'trimming') start(state.source, state.clip);
    },
    retry: () => {
      if (state.kind === 'failed' && state.source !== null && state.clip !== null) {
        start(state.source, state.clip);
      }
    },
    cancel: () => {
      stop();
      setState((previous) => {
        if (previous.kind !== 'uploading' && previous.kind !== 'processing') return previous;
        const { source, clip } = previous;
        return source === null || clip === null ? previous : { kind: 'trimming', source, clip };
      });
    },
    clear: () => {
      stop();
      setState(videoStateOf(options.current));
    },
    reset: (media) => {
      stop();
      setState(videoStateOf(media));
    },
  };
}
