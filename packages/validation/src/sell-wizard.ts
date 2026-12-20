import type { ItemCondition, ListingStatus, MediaStatus } from '@bholtav/shared-types';
import type { z } from 'zod';
import type { ValidationIssue } from './api-error.js';
import {
  type AttributeDefinition,
  type AttributeValue,
  listingDetailsSchema,
} from './categories.js';
import {
  listingPublishRequirementsSchema,
  MAX_LISTING_PHOTOS,
  MIN_LISTING_PHOTOS,
  type writeListingSchema,
} from './listings.js';
import {
  MAX_SOURCE_VIDEO_SECONDS,
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
  type VideoClip,
} from './media.js';
import { ValidationMessage } from './messages.js';

/*
 * The sell wizard (brief §2 sell flow, Step 9): the rules both apps share, so the website and the
 * mobile app guide the seller the same way and agree with the API's publish checks.
 *
 * Pure functions only. The apps keep the listing as the API returns it (`MyListing`) plus the
 * seller's unsaved edits, and use these helpers to show progress, find the step to fix and send
 * only the fields that changed.
 */

/** The wizard's steps, in order. */
export const SELL_STEPS = [
  'category',
  'details',
  'photos',
  'video',
  'price',
  'location',
  'preview',
] as const;
export type SellStep = (typeof SELL_STEPS)[number];

/** Tells whether a value (e.g. a URL segment) names a wizard step. */
export function isSellStep(value: unknown): value is SellStep {
  return typeof value === 'string' && (SELL_STEPS as readonly string[]).includes(value);
}

/** Position of a step, from 0 (`category`) to 6 (`preview`). */
export function sellStepIndex(step: SellStep): number {
  return SELL_STEPS.indexOf(step);
}

/** Fields that belong to each step (the first segment of an API issue path). */
const STEP_OF_FIELD: Readonly<Record<string, Exclude<SellStep, 'preview'>>> = {
  categoryId: 'category',
  title: 'details',
  description: 'details',
  condition: 'details',
  purchaseYear: 'details',
  reasonForSelling: 'details',
  details: 'details',
  photoIds: 'photos',
  photos: 'photos',
  videoId: 'video',
  video: 'video',
  pricePaise: 'price',
  minPricePaise: 'price',
  openToOffers: 'price',
  location: 'location',
  locality: 'location',
};

/**
 * The step where the field of an API validation issue is edited, e.g. `['details', 'ram']` →
 * `details`, `['photoIds', 2]` → `photos`. Null for a path no step edits (e.g. the whole body).
 */
export function sellStepOfIssuePath(
  path: readonly (string | number)[],
): Exclude<SellStep, 'preview'> | null {
  const field = path[0];
  if (typeof field !== 'string') return null;
  return Object.hasOwn(STEP_OF_FIELD, field) ? (STEP_OF_FIELD[field] ?? null) : null;
}

/** A photo or video of the listing, as far as the wizard needs it. */
export interface SellWizardMedia {
  readonly id: string;
  readonly status: MediaStatus;
}

/**
 * What the wizard checks of a listing. `MyListing` (GET /v1/listings/{id}) has this shape, and so
 * does a copy with the seller's unsaved edits.
 */
export interface SellWizardListing {
  readonly categoryId: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly condition: ItemCondition | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly pricePaise: number | null;
  readonly minPricePaise: number | null;
  readonly location: { readonly lat: number; readonly lng: number } | null;
  readonly photos: readonly SellWizardMedia[];
  readonly video: SellWizardMedia | null;
}

function mediaIssue(media: SellWizardMedia, path: (string | number)[]): ValidationIssue | null {
  if (media.status === 'ready') return null;
  if (media.status === 'failed' || media.status === 'deleted') {
    return { path, message: ValidationMessage.ListingMediaUnavailable };
  }
  return { path, message: ValidationMessage.ListingMediaNotReady };
}

/** Every issue that blocks publishing, as the API would report it (paths of the write request). */
function publishIssues(
  listing: SellWizardListing,
  fields: readonly AttributeDefinition[] | undefined,
  now: Date | undefined,
): ValidationIssue[] {
  const result = listingPublishRequirementsSchema.safeParse({
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    pricePaise: listing.pricePaise,
    minPricePaise: listing.minPricePaise,
    location: listing.location,
    photoIds: listing.photos.map((photo) => photo.id),
    videoId: listing.video?.id ?? null,
  });
  const issues: ValidationIssue[] = result.success
    ? []
    : result.error.issues.map((issue) => ({
        path: issue.path.filter((part) => typeof part !== 'symbol'),
        message: issue.message,
      }));

  listing.photos.forEach((photo, index) => {
    const issue = mediaIssue(photo, ['photoIds', index]);
    if (issue !== null) issues.push(issue);
  });
  if (listing.video !== null) {
    const issue = mediaIssue(listing.video, ['videoId']);
    if (issue !== null) issues.push(issue);
  }

  if (listing.categoryId !== null && fields !== undefined) {
    const details = listingDetailsSchema(fields, now === undefined ? {} : { now }).safeParse(
      listing.details,
    );
    if (!details.success) {
      for (const issue of details.error.issues) {
        issues.push({
          path: ['details', ...issue.path.filter((part) => typeof part !== 'symbol')],
          message: issue.message,
        });
      }
    }
  }
  return issues;
}

/**
 * The issues (message keys + paths, like the API's validation errors) that keep a step from being
 * complete. A step is complete when the listing has everything publishing needs from it:
 * - `category`: a category;
 * - `details`: title, description, condition and, when `fields` (the category's merged attribute
 *   schema from GET /v1/categories/{ref}) is given, the category's details; without `fields`
 *   only the common fields are checked;
 * - `photos`: 3–10 photos, all processed (`ready`);
 * - `video`: a processed video;
 * - `price`: an asking price, and a hidden minimum (if any) not above it;
 * - `location`: the item's location;
 * - `preview`: everything above.
 */
export function sellStepIssues(
  step: SellStep,
  listing: SellWizardListing,
  fields?: readonly AttributeDefinition[],
  now?: Date,
): ValidationIssue[] {
  const issues = publishIssues(listing, fields, now);
  if (step === 'preview') return issues;
  return issues.filter((issue) => sellStepOfIssuePath(issue.path) === step);
}

/** True when the step has nothing left to fix (see `sellStepIssues`). */
export function isSellStepComplete(
  step: SellStep,
  listing: SellWizardListing,
  fields?: readonly AttributeDefinition[],
  now?: Date,
): boolean {
  return sellStepIssues(step, listing, fields, now).length === 0;
}

/**
 * Where to resume a listing: the first step that is not complete, or `preview` when the listing
 * is ready to publish. Pass `fields` once the category is known, so missing details count.
 */
export function firstIncompleteSellStep(
  listing: SellWizardListing,
  fields?: readonly AttributeDefinition[],
  now?: Date,
): SellStep {
  const issues = publishIssues(listing, fields, now);
  for (const step of SELL_STEPS) {
    if (step === 'preview') break;
    if (issues.some((issue) => sellStepOfIssuePath(issue.path) === step)) return step;
  }
  return 'preview';
}

/**
 * How the wizard opens a listing:
 * - `draft`: drafts and rejected listings; edits are saved automatically (incomplete is fine);
 * - `edit`: in review, active or expired listings; changes are saved with "Save changes" and the
 *   listing must stay complete;
 * - `readonly`: reserved, sold, removed or deleted listings cannot be changed.
 */
export type SellWizardMode = 'draft' | 'edit' | 'readonly';

export function sellWizardMode(status: ListingStatus): SellWizardMode {
  switch (status) {
    case 'draft':
    case 'rejected':
      return 'draft';
    case 'pending_review':
    case 'active':
    case 'expired':
      return 'edit';
    case 'reserved':
    case 'sold':
    case 'removed':
    case 'archived':
      return 'readonly';
  }
}

// ── Saving edits ────────────────────────────────────────────────────────────

/** Body of PATCH /v1/listings/{id}, as the client sends it. */
export type ListingPatch = z.input<typeof writeListingSchema>;

/**
 * The writable fields of a listing as the wizard edits them. `sellDraftValuesOf` reads them from a
 * `MyListing`.
 */
export interface SellDraftValues {
  readonly categoryId: string | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly condition: ItemCondition | null;
  readonly purchaseYear: number | null;
  readonly reasonForSelling: string | null;
  readonly details: Readonly<Record<string, AttributeValue>>;
  readonly pricePaise: number | null;
  readonly openToOffers: boolean;
  readonly minPricePaise: number | null;
  readonly location: { readonly lat: number; readonly lng: number } | null;
  readonly locality: string | null;
  /** Ready photo media IDs in display order. */
  readonly photoIds: readonly string[];
  readonly videoId: string | null;
}

/** The listing as the API returns it to its seller (a subset of `MyListing`). */
export interface SavedSellListing extends Omit<SellDraftValues, 'photoIds' | 'videoId'> {
  readonly photos: readonly { readonly id: string }[];
  readonly video: { readonly id: string } | null;
}

/** The writable values of a saved listing. */
export function sellDraftValuesOf(listing: SavedSellListing): SellDraftValues {
  return {
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    purchaseYear: listing.purchaseYear,
    reasonForSelling: listing.reasonForSelling,
    details: listing.details,
    pricePaise: listing.pricePaise,
    openToOffers: listing.openToOffers,
    minPricePaise: listing.minPricePaise,
    location: listing.location,
    locality: listing.locality,
    photoIds: listing.photos.map((photo) => photo.id),
    videoId: listing.video?.id ?? null,
  };
}

/** The server trims text and stores blank text as null: compare the same way. */
function normalText(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Category details as they should be sent: text trimmed; empty text, empty choices, null and
 * undefined left out (a field left out is "not filled in"; the API refuses empty values).
 */
export function normalizeListingDetails(
  details: Readonly<Record<string, AttributeValue | null | undefined>>,
): Record<string, AttributeValue> {
  const normalized: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(details)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== '') normalized[key] = trimmed;
    } else if (Array.isArray(value)) {
      if (value.length > 0) normalized[key] = [...(value as readonly string[])];
    } else {
      normalized[key] = value;
    }
  }
  return normalized;
}

function sameValue(a: AttributeValue, b: AttributeValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    const left = a as readonly string[];
    const right = b as readonly string[];
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  return Object.is(a, b);
}

function sameDetails(
  a: Readonly<Record<string, AttributeValue>>,
  b: Readonly<Record<string, AttributeValue>>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => {
    const right = b[key];
    const left = a[key];
    return left !== undefined && right !== undefined && sameValue(left, right);
  });
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length && a.every((id, index) => id.toLowerCase() === b[index]?.toLowerCase())
  );
}

function sameId(a: string | null, b: string | null): boolean {
  return a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase();
}

/**
 * The PATCH body that turns `saved` (the listing as last saved, or its `sellDraftValuesOf`) into
 * `edited`: only the fields that differ. Fields missing from `edited` are not compared (a step can
 * pass just its own fields). Text is compared trimmed (blank = null) and details normalized, the
 * way the server stores them, so a saved edit never shows up as a change again. Returns `{}` when
 * nothing changed.
 */
export function diffListingPatch(
  saved: SellDraftValues | SavedSellListing,
  edited: Partial<SellDraftValues>,
): ListingPatch {
  const base = 'photos' in saved ? sellDraftValuesOf(saved) : saved;
  const patch: { -readonly [K in keyof ListingPatch]: ListingPatch[K] } = {};

  if (edited.categoryId !== undefined && !sameId(edited.categoryId, base.categoryId)) {
    patch.categoryId = edited.categoryId;
  }
  for (const key of ['title', 'description', 'reasonForSelling', 'locality'] as const) {
    const value = edited[key];
    if (value !== undefined && normalText(value) !== normalText(base[key])) {
      patch[key] = normalText(value);
    }
  }
  if (edited.condition !== undefined && edited.condition !== base.condition) {
    patch.condition = edited.condition;
  }
  for (const key of ['purchaseYear', 'pricePaise', 'minPricePaise'] as const) {
    const value = edited[key];
    if (value !== undefined && !Object.is(value, base[key])) patch[key] = value;
  }
  if (edited.openToOffers !== undefined && edited.openToOffers !== base.openToOffers) {
    patch.openToOffers = edited.openToOffers;
  }
  if (edited.details !== undefined) {
    const details = normalizeListingDetails(edited.details);
    if (!sameDetails(details, normalizeListingDetails(base.details))) patch.details = details;
  }
  if (edited.location !== undefined) {
    const a = edited.location;
    const b = base.location;
    const same = a === null || b === null ? a === b : a.lat === b.lat && a.lng === b.lng;
    if (!same) patch.location = a === null ? null : { lat: a.lat, lng: a.lng };
  }
  if (edited.photoIds !== undefined && !sameIds(edited.photoIds, base.photoIds)) {
    patch.photoIds = [...edited.photoIds];
  }
  if (edited.videoId !== undefined && !sameId(edited.videoId, base.videoId)) {
    patch.videoId = edited.videoId;
  }
  return patch;
}

// ── Photos and video ────────────────────────────────────────────────────────

/** Photos a listing needs before it can be published, and the most it can have. */
export const SELL_PHOTO_LIMITS = { min: MIN_LISTING_PHOTOS, max: MAX_LISTING_PHOTOS } as const;

/**
 * Whether a picked video can be used: `too_short` below MIN_VIDEO_SECONDS, `too_long` above
 * MAX_SOURCE_VIDEO_SECONDS (record or pick a shorter one), null when it can be used.
 */
export function sourceVideoDurationProblem(
  durationSeconds: number,
): 'too_short' | 'too_long' | null {
  if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_VIDEO_SECONDS) return 'too_short';
  if (durationSeconds > MAX_SOURCE_VIDEO_SECONDS) return 'too_long';
  return null;
}

/** Clip times are kept to the millisecond (players report long fractions). */
function roundSeconds(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/**
 * The clip the trim screen starts with: the first 10 seconds, or the whole video when it is
 * 5–10 seconds long. Null when the video is shorter than MIN_VIDEO_SECONDS (it cannot be used).
 */
export function defaultVideoClip(durationSeconds: number): VideoClip | null {
  if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_VIDEO_SECONDS) return null;
  return {
    startSeconds: 0,
    endSeconds: roundSeconds(Math.min(durationSeconds, MAX_VIDEO_SECONDS)),
  };
}

/**
 * Moves and resizes a clip the seller is editing so it stays valid: 5–10 seconds long, inside the
 * video (and inside its first MAX_SOURCE_VIDEO_SECONDS). The length is kept when possible, then
 * the start. Null when the video is too short for any clip.
 */
export function clampVideoClip(clip: VideoClip, durationSeconds: number): VideoClip | null {
  if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_VIDEO_SECONDS) return null;
  const usable = Math.min(durationSeconds, MAX_SOURCE_VIDEO_SECONDS);
  const requested =
    Number.isFinite(clip.endSeconds - clip.startSeconds) && clip.endSeconds > clip.startSeconds
      ? clip.endSeconds - clip.startSeconds
      : MAX_VIDEO_SECONDS;
  const length = Math.min(Math.max(requested, MIN_VIDEO_SECONDS), MAX_VIDEO_SECONDS, usable);
  const start = Math.min(
    Math.max(Number.isFinite(clip.startSeconds) ? clip.startSeconds : 0, 0),
    usable - length,
  );
  const startSeconds = roundSeconds(start);
  // Rounding never pushes the end past the usable part of the video.
  const endSeconds = Math.min(roundSeconds(start + length), roundSeconds(usable));
  return { startSeconds, endSeconds };
}

/** Within this much of the start/end, a clip counts as "the whole video". */
const WHOLE_VIDEO_TOLERANCE_SECONDS = 0.05;

/**
 * Whether the upload must ask the server to cut `clip` out of the video: always for a video longer
 * than MAX_VIDEO_SECONDS, and for a 5–10 second video unless the clip is the whole of it.
 */
export function needsVideoClip(clip: VideoClip, durationSeconds: number): boolean {
  if (durationSeconds > MAX_VIDEO_SECONDS) return true;
  return (
    clip.startSeconds > WHOLE_VIDEO_TOLERANCE_SECONDS ||
    clip.endSeconds < durationSeconds - WHOLE_VIDEO_TOLERANCE_SECONDS
  );
}
