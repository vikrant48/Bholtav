import {
  updateMarketplaceSettingsSchema,
  updateModerationSettingsSchema,
  type AdminMarketplaceSettings,
  type UpdateModerationSettingsRequest,
} from '@bholtav/validation';
import type { z } from 'zod';

/** One number of a settings form. */
export interface SettingField<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly unit: string;
}

export interface SettingGroup<K extends string> {
  readonly title: string;
  readonly fields: readonly SettingField<K>[];
}

export type MarketplaceKey = keyof AdminMarketplaceSettings;
export type ModerationKey = keyof UpdateModerationSettingsRequest;

/** The marketplace form (`marketplace_settings`), grouped as the brief describes them. */
export const MARKETPLACE_GROUPS: readonly SettingGroup<MarketplaceKey>[] = [
  {
    title: 'Bargaining',
    fields: [
      { key: 'minOfferPercent', label: 'Minimum offer', unit: '% of asking price' },
      { key: 'maxBuyerProposals', label: 'Buyer proposals per negotiation', unit: 'proposals' },
      { key: 'offerExpiryHours', label: 'Offer expiry', unit: 'hours' },
      { key: 'reservationHours', label: 'Reservation length', unit: 'hours' },
      {
        key: 'negotiationCooldownHours',
        label: 'Cooldown before a new negotiation',
        unit: 'hours',
      },
      {
        key: 'maxNegotiationsPerWindow',
        label: 'Negotiations per buyer per listing',
        unit: 'per window',
      },
      { key: 'negotiationWindowDays', label: 'Negotiation window', unit: 'days' },
    ],
  },
  {
    title: 'Secure Pay and orders',
    fields: [
      {
        key: 'buyerProtectionFeeBps',
        label: 'Buyer protection fee',
        unit: 'basis points (200 = 2%)',
      },
      { key: 'escrowAutoReleaseHours', label: 'Escrow auto-release', unit: 'hours' },
      { key: 'handoverDays', label: 'Seller hand-over deadline', unit: 'days' },
      { key: 'meetupConfirmHours', label: 'Meetup confirmation window', unit: 'hours' },
      { key: 'meetupDays', label: 'Meetup deadline', unit: 'days' },
      { key: 'reviewWindowDays', label: 'Review window', unit: 'days' },
    ],
  },
  {
    title: 'Listings and alerts',
    fields: [
      { key: 'listingActiveDays', label: 'Listing active period', unit: 'days' },
      { key: 'listingRenewWindowDays', label: 'Renew allowed in the last', unit: 'days' },
      {
        key: 'savedSearchAlertWindowMinutes',
        label: 'Saved-search alert batching',
        unit: 'minutes',
      },
      { key: 'priceDropAlertMinIntervalHours', label: 'Price-drop alert interval', unit: 'hours' },
    ],
  },
];

/** The moderation form (`moderation_settings`). */
export const MODERATION_GROUPS: readonly SettingGroup<ModerationKey>[] = [
  {
    title: 'New accounts',
    fields: [
      { key: 'newAccountDays', label: 'Account counts as new for', unit: 'days (0 = off)' },
      { key: 'newAccountMaxListingsPerDay', label: 'New listings per day', unit: 'listings' },
      { key: 'newAccountMaxActiveListings', label: 'Active listings', unit: 'listings' },
      { key: 'newAccountBurstReviewAfter', label: 'Review from listing number', unit: 'in 24 h' },
      { key: 'newAccountMaxConversationsPerDay', label: 'New chats per day', unit: 'chats' },
      { key: 'newAccountMaxNegotiationsPerDay', label: 'New offers per day', unit: 'negotiations' },
    ],
  },
  {
    title: 'Reports and pricing',
    fields: [
      { key: 'reportAutoHideThreshold', label: 'Reports that hide a listing', unit: 'accounts' },
      {
        key: 'priceBelowMarketRatioBps',
        label: 'Review below market',
        unit: 'basis points of median',
      },
      {
        key: 'priceMarketMinSamples',
        label: 'Listings needed for a market price',
        unit: 'listings',
      },
    ],
  },
  {
    title: 'Images',
    fields: [
      { key: 'nsfwRejectConfidence', label: 'Reject explicit images from', unit: '% confidence' },
      { key: 'nsfwReviewConfidence', label: 'Review explicit images from', unit: '% confidence' },
      {
        key: 'duplicateImageMaxDistance',
        label: 'Duplicate photo distance',
        unit: 'bits (Hamming)',
      },
    ],
  },
];

/** Form values: what the admin typed, per key. */
export type SettingsDraft<K extends string> = Readonly<Record<K, string>>;

export function toDraft<K extends string>(
  groups: readonly SettingGroup<K>[],
  values: Readonly<Record<K, number>>,
): Record<K, string> {
  const draft = {} as Record<K, string>;
  for (const group of groups) {
    for (const field of group.fields) draft[field.key] = String(values[field.key]);
  }
  return draft;
}

/** One changed value in the "what changes" summary. */
export interface SettingChange<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly unit: string;
  readonly from: number;
  readonly to: number;
}

/** The values that differ between the saved settings and the parsed form, in form order. */
export function diffSettings<K extends string>(
  groups: readonly SettingGroup<K>[],
  before: Readonly<Record<K, number>>,
  after: Readonly<Record<K, number>>,
): SettingChange<K>[] {
  const changes: SettingChange<K>[] = [];
  for (const group of groups) {
    for (const field of group.fields) {
      if (before[field.key] !== after[field.key]) {
        changes.push({ ...field, from: before[field.key], to: after[field.key] });
      }
    }
  }
  return changes;
}

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>> };

/** Strict whole numbers only: "", "1.5" and "1e3" are refused before Zod sees them. */
function toNumber(text: string): number {
  const trimmed = text.trim();
  return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

function parseWith<T>(
  schema: z.ZodType<T>,
  draft: Readonly<Record<string, string>>,
): ParseResult<T> {
  const input = Object.fromEntries(
    Object.entries(draft).map(([key, text]) => [key, toNumber(text)]),
  );
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.map(String).join('.') || '_form';
    errors[key] ??= describeIssue(issue);
  }
  return { ok: false, errors };
}

function describeIssue(issue: z.core.$ZodIssue): string {
  if (issue.code === 'too_small' || issue.code === 'too_big') {
    const bound = issue.code === 'too_small' ? 'at least' : 'at most';
    return `Must be ${bound} ${String(issue.code === 'too_small' ? issue.minimum : issue.maximum)}.`;
  }
  if (issue.code === 'invalid_type') return 'Enter a whole number.';
  return 'Invalid value.';
}

/** Validated with the same schema as the API (`updateMarketplaceSettingsSchema`). */
export function parseMarketplaceDraft(
  draft: SettingsDraft<MarketplaceKey>,
): ParseResult<AdminMarketplaceSettings> {
  const result = parseWith(updateMarketplaceSettingsSchema, draft);
  if (!result.ok && result.errors.listingRenewWindowDays === 'Invalid value.') {
    return {
      ok: false,
      errors: {
        ...result.errors,
        listingRenewWindowDays: 'Cannot be longer than the active period.',
      },
    };
  }
  return result;
}

/** Validated with the same schema as the API (`updateModerationSettingsSchema`). */
export function parseModerationDraft(
  draft: SettingsDraft<ModerationKey>,
): ParseResult<UpdateModerationSettingsRequest> {
  const result = parseWith(updateModerationSettingsSchema, draft);
  if (!result.ok && result.errors.nsfwReviewConfidence === 'Invalid value.') {
    return {
      ok: false,
      errors: { ...result.errors, nsfwReviewConfidence: 'Cannot be above the reject confidence.' },
    };
  }
  return result;
}
