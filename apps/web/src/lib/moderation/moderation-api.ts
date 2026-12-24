import {
  blocksCreate,
  blocksList,
  blocksRemove,
  blocksStatus,
  reportsCreate,
  type Client,
} from '@bholtav/api-client';
import {
  createReportSchema,
  LISTING_REPORT_REASONS,
  USER_REPORT_REASONS,
  type BlockedUsersPage,
  type CreateReportRequest,
  type ReportReason,
  type ReportTargetType,
} from '@bholtav/validation';
import { apiError } from '@/lib/api-error';
import { fieldErrors } from '@/lib/validation';

/*
 * Reports and blocks (Step 19) as small calls that never throw: `{ ok: true, data }` or
 * `{ ok: false, key }` with the error code to translate.
 */

export type ModerationResult<T> = { ok: true; data: T } | { ok: false; key: string };

/** What a report is about: a listing, or a user (public profile, chat). */
export type ReportTarget =
  { type: 'listing'; listingId: string } | { type: 'user'; userId: string };

export type ReportFormResult =
  | { ok: true; body: CreateReportRequest }
  | { ok: false; field: 'reason' | 'description' | 'target'; key: string };

/**
 * Checks the report form with the shared schema (the server checks it again). A missing reason
 * gets its own text; the description is optional (contact details are allowed: only moderators
 * read it).
 */
export function validateReportForm(
  target: ReportTarget,
  reason: ReportReason | null,
  description: string,
): ReportFormResult {
  if (reason === null) return { ok: false, field: 'reason', key: 'report.reason_required' };
  const trimmed = description.trim();
  const parsed = createReportSchema.safeParse({
    targetType: target.type,
    ...(target.type === 'listing' ? { listingId: target.listingId } : { userId: target.userId }),
    reason,
    ...(trimmed === '' ? {} : { description: trimmed }),
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  const fields = fieldErrors(parsed.error);
  if (fields.description !== undefined) {
    return { ok: false, field: 'description', key: fields.description };
  }
  if (fields.reason !== undefined) return { ok: false, field: 'reason', key: fields.reason };
  return {
    ok: false,
    field: 'target',
    key: Object.values(fields)[0] ?? 'validation.invalid',
  };
}

export async function sendReport(
  client: Client,
  body: CreateReportRequest,
): Promise<ModerationResult<{ id: string }>> {
  try {
    const { data, error } = await reportsCreate({ client, body });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Blocks a user (idempotent; the API answers 204). */
export async function blockUser(client: Client, userId: string): Promise<ModerationResult<null>> {
  try {
    const { error, response } = await blocksCreate({ client, body: { userId } });
    if (response?.ok !== true) return { ok: false, key: apiError(error).key };
    return { ok: true, data: null };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Unblocks a user (idempotent; the API answers 204). */
export async function unblockUser(client: Client, userId: string): Promise<ModerationResult<null>> {
  try {
    const { error, response } = await blocksRemove({ client, path: { userId } });
    if (response?.ok !== true) return { ok: false, key: apiError(error).key };
    return { ok: true, data: null };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** One page of the caller's blocked users, newest block first. */
export async function loadBlockedUsers(
  client: Client,
  cursor: string | null,
  limit = 20,
): Promise<ModerationResult<BlockedUsersPage>> {
  try {
    const { data, error } = await blocksList({
      client,
      query: { limit: String(limit), ...(cursor === null ? {} : { cursor }) },
    });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/**
 * Whether the caller blocked this user (the Block / Unblock button; `GET /v1/blocks/{userId}`).
 * Never tells whether the other user blocked the caller. Null when it could not be read.
 */
export async function findOwnBlock(client: Client, userId: string): Promise<boolean | null> {
  try {
    const { data } = await blocksStatus({ client, path: { userId } });
    return data === undefined ? null : data.blocked;
  } catch {
    return null;
  }
}

/** The reasons offered for a target, in display order. */
export function reportReasonsFor(type: ReportTargetType): readonly ReportReason[] {
  return type === 'listing' ? LISTING_REPORT_REASONS : USER_REPORT_REASONS;
}
