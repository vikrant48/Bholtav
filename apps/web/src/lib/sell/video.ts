/** Give up reading a video's length after this long. */
const READ_TIMEOUT_MS = 15_000;

/**
 * Reads the length of a video file in seconds with a hidden <video> element (metadata only).
 * Null when the browser cannot read it. WebM files from MediaRecorder report an infinite length
 * until the player seeks to the end, which is done here.
 */
export function readVideoDuration(file: Blob): Promise<number | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  return new Promise<number | null>((resolve) => {
    let done = false;
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.ontimeupdate = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => {
      finish(null);
    }, READ_TIMEOUT_MS);
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        finish(video.duration);
        return;
      }
      video.ontimeupdate = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) finish(video.duration);
      };
      video.currentTime = Number.MAX_SAFE_INTEGER;
    };
    video.onerror = () => {
      finish(null);
    };
    video.src = url;
  });
}

/** `m:ss.s`, e.g. 75.25 → `1:15.3`. */
export function formatClipTime(seconds: number): string {
  const tenths = Math.round(Math.max(seconds, 0) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${String(minutes)}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}
