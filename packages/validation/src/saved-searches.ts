import { z } from 'zod';
import { ValidationMessage, typeError } from './messages.js';
import { type ListingSearchQuery, toListingSearchParams } from './search.js';

/*
 * Saved searches (Step 13). A signed-in user saves the filters of a search; when new listings that
 * match are published, the worker adds an in-app alert (at most one per search per configured
 * window, e.g. "3 new items for <name>"). Every endpoint is under `/v1/me/saved-searches` and only
 * ever touches the caller's own searches.
 *
 * `params` are the search's query parameters as `toListingSearchParams` writes them (the website's
 * and the app's search URLs), without `cursor` and `limit`. The API validates them with
 * `listingSearchQuerySchema`, exactly like a search request.
 */

/** Most saved searches per user. */
export const MAX_SAVED_SEARCHES_PER_USER = 20;
/** Longest saved search name (characters). */
export const SAVED_SEARCH_NAME_MAX = 60;
/** "N new" counts stop here (the clients show "99+"). */
export const MAX_SAVED_SEARCH_NEW_MATCH_COUNT = 99;

/** Bounds on the raw `params` object (the API then validates them as a search). */
const MAX_PARAMS = 50;
const MAX_PARAM_NAME_LENGTH = 64;
const MAX_PARAM_VALUE_LENGTH = 1_000;

/** Error codes of the saved-search endpoints (besides validation errors). */
export const SavedSearchErrorCode = {
  /** No such saved search of this user (also for other users' searches). */
  NotFound: 'saved_search.not_found',
  /** The user already has MAX_SAVED_SEARCHES_PER_USER saved searches. */
  LimitReached: 'saved_search.limit_reached',
  /** The user already saved a search with exactly these filters. */
  Duplicate: 'saved_search.duplicate',
} as const;
export type SavedSearchErrorCode = (typeof SavedSearchErrorCode)[keyof typeof SavedSearchErrorCode];

/** A saved search's name: trimmed, 1 to SAVED_SEARCH_NAME_MAX characters. */
export const savedSearchNameSchema = z
  .string({
    error: typeError(
      ValidationMessage.SavedSearchNameRequired,
      ValidationMessage.SavedSearchNameRequired,
    ),
  })
  .trim()
  .min(1, { error: ValidationMessage.SavedSearchNameRequired, abort: true })
  .refine((value) => Array.from(value).length <= SAVED_SEARCH_NAME_MAX, {
    error: ValidationMessage.SavedSearchNameTooLong,
  });

/** Search parameters as plain strings (shape only; the API validates them as a search). */
const searchParamsRecordSchema = z
  .record(z.string().min(1).max(MAX_PARAM_NAME_LENGTH), z.string().max(MAX_PARAM_VALUE_LENGTH), {
    error: ValidationMessage.Invalid,
  })
  .refine((params) => Object.keys(params).length <= MAX_PARAMS, {
    error: ValidationMessage.Invalid,
  });

/** POST /v1/me/saved-searches. */
export const savedSearchCreateSchema = z.strictObject(
  {
    name: savedSearchNameSchema,
    params: searchParamsRecordSchema,
    alertsEnabled: z.boolean({ error: ValidationMessage.Invalid }).default(true),
  },
  { error: ValidationMessage.Invalid },
);
export type SavedSearchCreateRequest = z.input<typeof savedSearchCreateSchema>;

/** PATCH /v1/me/saved-searches/{id}: at least one field. */
export const savedSearchUpdateSchema = z
  .strictObject(
    {
      name: savedSearchNameSchema.optional(),
      alertsEnabled: z.boolean({ error: ValidationMessage.Invalid }).optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => value.name !== undefined || value.alertsEnabled !== undefined, {
    error: ValidationMessage.Invalid,
  });
export type SavedSearchUpdateRequest = z.output<typeof savedSearchUpdateSchema>;

const timestampSchema = z.iso.datetime({ offset: true });

export const savedSearchSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** Query parameters to open the search with (no cursor or limit). */
    params: z.record(z.string(), z.string()),
    alertsEnabled: z.boolean(),
    /** Matching listings published since the user last opened it (capped at 99). */
    newMatchCount: z.number().int().min(0).max(MAX_SAVED_SEARCH_NEW_MATCH_COUNT),
    createdAt: timestampSchema,
  })
  .meta({ id: 'SavedSearch' });
export type SavedSearch = z.output<typeof savedSearchSchema>;

/** GET /v1/me/saved-searches: newest first, at most MAX_SAVED_SEARCHES_PER_USER. */
export const savedSearchListSchema = z
  .object({ items: z.array(savedSearchSchema).max(MAX_SAVED_SEARCHES_PER_USER) })
  .meta({ id: 'SavedSearchList' });
export type SavedSearchList = z.output<typeof savedSearchListSchema>;

/**
 * The parameters a saved search stores for a validated search: `toListingSearchParams` without
 * `cursor` and `limit` (the sort is kept).
 */
export function savedSearchParamsOf(query: ListingSearchQuery): Record<string, string> {
  return toListingSearchParams({ ...query, cursor: undefined, limit: undefined });
}
