// Typed client for the Bhavbol API. Everything under ./generated is produced by
// `pnpm api:generate` from apps/api/openapi/openapi.json – never edit it by hand.
export * from './generated/index.js';
export type { Client, Config, RequestResult } from './generated/client/index.js';
export { createApiClient } from './create-api-client.js';
export type { ApiClientOptions } from './create-api-client.js';
export {
  ACCOUNT_RESTRICTION_CODES,
  AccountRestrictedError,
  AuthSessionManager,
  readAccountRestriction,
  SessionExpiredError,
} from './auth-session.js';
export type {
  AccountRestriction,
  AccountRestrictionCode,
  AuthSessionOptions,
  RefreshTokenStore,
  RestoreResult,
} from './auth-session.js';
export { MediaUploadError } from './media-upload-error.js';
export { uploadImage } from './upload-image.js';
export type { ImageUploadFile, UploadImageOptions } from './upload-image.js';
export { uploadVideo } from './upload-video.js';
export type { UploadVideoClip, UploadVideoOptions, VideoUploadFile } from './upload-video.js';
export { retryUpload } from './retry-upload.js';
export type { RetryUploadOptions } from './retry-upload.js';
export { defaultXhrFactory, sendWithProgress } from './send-with-progress.js';
export type {
  SendWithProgressOptions,
  XhrBody,
  XhrFactory,
  XhrLike,
  XhrProgressEvent,
} from './send-with-progress.js';
