/** How long a presigned image upload URL stays valid. */
export const IMAGE_UPLOAD_URL_TTL_SECONDS = 600;
/** An image upload not completed within this time is marked failed by the worker. */
export const IMAGE_UPLOAD_EXPIRY_SECONDS = 3600;
/** Mux keeps a direct-upload URL open this long. */
export const VIDEO_UPLOAD_URL_TTL_SECONDS = 3600;
/** A video upload that Mux has not received by then is marked failed by the worker. */
export const VIDEO_UPLOAD_EXPIRY_SECONDS = 3 * 3600;
/** Uploads a user may have waiting at once (abuse guard). */
export const MAX_PENDING_UPLOADS_PER_USER = 30;
/** Upload URLs per user per hour. */
export const UPLOADS_PER_HOUR_PER_USER = 120;

/** Outbox event types the worker consumes (shared with the worker through @bholtav/db). */
export { MediaOutboxEvent as MediaEvent } from '@bholtav/db';
