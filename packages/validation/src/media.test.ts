import { describe, expect, it } from 'vitest';
import {
  createMediaUploadSchema,
  MAX_IMAGE_BYTES,
  MAX_SOURCE_VIDEO_SECONDS,
  MAX_VIDEO_BYTES,
  mediaSchema,
  uploadTargetSchema,
} from './media.js';
import { ValidationMessage } from './messages.js';

function issues(input: unknown): Record<string, string> {
  const result = createMediaUploadSchema.safeParse(input);
  if (result.success) return {};
  return Object.fromEntries(
    result.error.issues.map((issue) => [issue.path.join('.'), issue.message]),
  );
}

describe('createMediaUploadSchema', () => {
  it('accepts images and videos within the limits', () => {
    expect(
      issues({ purpose: 'listing_photo', contentType: 'image/jpeg', byteSize: MAX_IMAGE_BYTES }),
    ).toEqual({});
    expect(issues({ purpose: 'avatar', contentType: 'image/webp', byteSize: 1 })).toEqual({});
    expect(
      issues({ purpose: 'listing_video', contentType: 'video/mp4', byteSize: MAX_VIDEO_BYTES }),
    ).toEqual({});
  });

  it('rejects the wrong type for the purpose, and oversized files', () => {
    expect(
      issues({ purpose: 'listing_photo', contentType: 'image/svg+xml', byteSize: 10 }),
    ).toEqual({
      contentType: ValidationMessage.MediaTypeNotAllowed,
    });
    expect(issues({ purpose: 'listing_video', contentType: 'image/jpeg', byteSize: 10 })).toEqual({
      contentType: ValidationMessage.MediaTypeNotAllowed,
    });
    expect(
      issues({ purpose: 'avatar', contentType: 'image/png', byteSize: MAX_IMAGE_BYTES + 1 }),
    ).toEqual({
      byteSize: ValidationMessage.MediaPhotoTooLarge,
    });
    expect(
      issues({ purpose: 'listing_video', contentType: 'video/mp4', byteSize: MAX_VIDEO_BYTES + 1 }),
    ).toEqual({
      byteSize: ValidationMessage.MediaVideoTooLarge,
    });
  });

  it('rejects bad sizes, unknown purposes and extra fields', () => {
    expect(issues({ purpose: 'avatar', contentType: 'image/png', byteSize: 0 }).byteSize).toBe(
      ValidationMessage.MediaSizeInvalid,
    );
    expect(issues({ purpose: 'avatar', contentType: 'image/png', byteSize: 1.5 }).byteSize).toBe(
      ValidationMessage.MediaSizeInvalid,
    );
    expect(issues({ purpose: 'banner', contentType: 'image/png', byteSize: 1 }).purpose).toBe(
      ValidationMessage.EnumInvalid,
    );
    expect(
      Object.keys(issues({ purpose: 'avatar', contentType: 'image/png', byteSize: 1, key: 'x' })),
    ).toEqual(['']);
  });
});

describe('createMediaUploadSchema clip', () => {
  const video = { purpose: 'listing_video', contentType: 'video/mp4', byteSize: 1000 };

  it('accepts a 5–10 second window of the uploaded video', () => {
    expect(issues({ ...video, clip: { startSeconds: 0, endSeconds: 10 } })).toEqual({});
    expect(issues({ ...video, clip: { startSeconds: 12.5, endSeconds: 17.5 } })).toEqual({});
    expect(
      issues({
        ...video,
        clip: { startSeconds: MAX_SOURCE_VIDEO_SECONDS - 7, endSeconds: MAX_SOURCE_VIDEO_SECONDS },
      }),
    ).toEqual({});
    expect(createMediaUploadSchema.parse(video).clip).toBeUndefined();
  });

  it('refuses windows that are too short, too long or outside the allowed part', () => {
    for (const clip of [
      { startSeconds: 0, endSeconds: 4.9 },
      { startSeconds: 0, endSeconds: 10.5 },
      { startSeconds: 8, endSeconds: 3 },
      { startSeconds: -1, endSeconds: 5 },
      { startSeconds: MAX_SOURCE_VIDEO_SECONDS - 5, endSeconds: MAX_SOURCE_VIDEO_SECONDS + 1 },
      { startSeconds: 0, endSeconds: Number.POSITIVE_INFINITY },
      { startSeconds: '0', endSeconds: 5 },
      { startSeconds: 0 },
      { startSeconds: 0, endSeconds: 5, extra: 1 },
    ]) {
      const found = issues({ ...video, clip });
      expect(Object.keys(found).length, JSON.stringify(clip)).toBeGreaterThan(0);
      for (const message of Object.values(found)) {
        expect(message).toBe(ValidationMessage.MediaClipInvalid);
      }
    }
  });

  it('allows a clip only for videos', () => {
    expect(
      issues({
        purpose: 'listing_photo',
        contentType: 'image/jpeg',
        byteSize: 10,
        clip: { startSeconds: 0, endSeconds: 5 },
      }),
    ).toEqual({ clip: ValidationMessage.MediaClipInvalid });
  });
});

describe('response shapes', () => {
  it('describes both upload methods', () => {
    expect(
      uploadTargetSchema.parse({
        method: 'POST',
        url: 'http://localhost:9000/bholtav-media',
        fields: { key: 'uploads/x' },
        expiresAt: '2026-12-20T10:00:00.000Z',
      }).method,
    ).toBe('POST');
    expect(
      uploadTargetSchema.safeParse({
        method: 'PUT',
        url: 'https://storage.googleapis.com/x',
        expiresAt: '2026-12-20T10:00:00Z',
      }).success,
    ).toBe(true);
  });

  it('accepts a pending media item without image or video', () => {
    expect(
      mediaSchema.safeParse({
        id: '0193b3a0-7c1e-7d2a-9f00-123456789abc',
        purpose: 'listing_photo',
        status: 'pending_upload',
        failureReason: null,
        image: null,
        video: null,
        createdAt: '2026-12-20T10:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
