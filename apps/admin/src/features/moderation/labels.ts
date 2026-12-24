import {
  type ModerationAction,
  type ModerationCaseKind,
  SELLER_MODERATION_REASONS,
  type SellerModerationReason,
} from '@bholtav/validation';
import type { BadgeTone } from '@/components/ui';

export const CASE_KIND_LABELS: Readonly<Record<ModerationCaseKind, string>> = {
  listing_review: 'Listing review',
  listing_reports: 'Reported listing',
  user_reports: 'Reported user',
};

export const ACTION_LABELS: Readonly<Record<ModerationAction, string>> = {
  approve: 'Approve',
  reject: 'Reject',
  remove: 'Remove',
  dismiss: 'Dismiss reports',
  uphold: 'Uphold reports',
};

/** What each action does, shown in the confirmation. */
export const ACTION_DESCRIPTIONS: Readonly<Record<ModerationAction, string>> = {
  approve: 'The listing goes live (reports on it are dismissed).',
  reject: 'The listing is rejected. The seller sees the reason and can edit and publish again.',
  remove: 'The listing is removed for good; a reservation ends and the seller is told why.',
  dismiss: 'The reports are closed without effect.',
  uphold: 'The reports are upheld; this lowers the user’s Trust Score.',
};

/**
 * The actions the API allows per case kind (AdminModerationService): a pending listing can be
 * approved, rejected or removed; a reported listing also takes dismiss/uphold; a reported user only
 * dismiss/uphold (suspend or ban from the user page).
 */
export function actionsFor(kind: ModerationCaseKind): ModerationAction[] {
  switch (kind) {
    case 'listing_review':
      return ['approve', 'reject', 'remove'];
    case 'listing_reports':
      return ['approve', 'dismiss', 'uphold', 'reject', 'remove'];
    case 'user_reports':
      return ['dismiss', 'uphold'];
  }
}

export function needsSellerReason(action: ModerationAction): boolean {
  return action === 'reject' || action === 'remove';
}

export function isDestructive(action: ModerationAction): boolean {
  return action === 'reject' || action === 'remove' || action === 'uphold';
}

export const SELLER_REASON_LABELS: Readonly<Record<SellerModerationReason, string>> = {
  'moderation.prohibited_item': 'Prohibited item',
  'moderation.inappropriate_image': 'Inappropriate image',
  'moderation.duplicate': 'Duplicate listing',
  'moderation.misleading': 'Misleading details',
  'moderation.wrong_category': 'Wrong category',
  'moderation.scam': 'Suspected scam',
  'moderation.offensive': 'Offensive content',
  'moderation.reported': 'Reported by users',
  'moderation.other': 'Other',
};

export const SELLER_REASONS = SELLER_MODERATION_REASONS;

/** Badge tone for account and listing statuses. */
export function statusTone(status: string): BadgeTone {
  switch (status) {
    case 'active':
    case 'approved':
    case 'dismissed':
    case 'resolved':
      return 'good';
    case 'pending_review':
    case 'open':
    case 'suspended':
    case 'reserved':
      return 'warn';
    case 'banned':
    case 'removed':
    case 'rejected':
    case 'upheld':
    case 'deleted':
      return 'bad';
    default:
      return 'neutral';
  }
}
