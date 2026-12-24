import type { ListingStatus, MyListingSummary } from '@bholtav/api-client';
import { RENEW_WINDOW_DAYS } from '@bholtav/validation';

/** Tabs of the "My listings" dashboard (each one but `all` filters by that status). */
export const MY_LISTING_TABS = [
  'all',
  'draft',
  'pending_review',
  'active',
  'reserved',
  'sold',
  'expired',
  'rejected',
] as const;
export type MyListingTab = (typeof MY_LISTING_TABS)[number];

export function isMyListingTab(value: unknown): value is MyListingTab {
  return typeof value === 'string' && (MY_LISTING_TABS as readonly string[]).includes(value);
}

/** What the seller can do with a listing from the dashboard. */
export type MyListingAction =
  'continue' | 'edit' | 'mark_sold' | 'renew' | 'delete_draft' | 'remove';

const DAY_MS = 24 * 3600_000;

/**
 * Expired listings, and active ones expiring within the renew window, can be renewed. The window
 * comes from the client settings (`listingRenewWindowDays`, Step 20); RENEW_WINDOW_DAYS is only
 * the default while they load.
 */
export function canRenew(
  listing: Pick<MyListingSummary, 'status' | 'expiresAt'>,
  now: Date = new Date(),
  renewWindowDays: number = RENEW_WINDOW_DAYS,
): boolean {
  if (listing.status === 'expired') return true;
  if (listing.status !== 'active' || listing.expiresAt === null) return false;
  return new Date(listing.expiresAt).getTime() - now.getTime() <= renewWindowDays * DAY_MS;
}

/**
 * Actions by status: drafts and rejected listings continue in the wizard; listings in review,
 * active or expired are edited; active ones can be marked as sold; renewable ones renewed; every
 * listing except a reserved (or already deleted) one can be deleted.
 */
export function myListingActions(
  listing: Pick<MyListingSummary, 'status' | 'expiresAt'>,
  now: Date = new Date(),
  renewWindowDays: number = RENEW_WINDOW_DAYS,
): MyListingAction[] {
  const actions: MyListingAction[] = [];
  const status: ListingStatus = listing.status;
  if (status === 'draft' || status === 'rejected') actions.push('continue');
  if (status === 'pending_review' || status === 'active' || status === 'expired') {
    actions.push('edit');
  }
  if (status === 'active') actions.push('mark_sold');
  if (canRenew(listing, now, renewWindowDays)) actions.push('renew');
  if (status === 'draft') actions.push('delete_draft');
  else if (status !== 'reserved' && status !== 'archived') actions.push('remove');
  return actions;
}

/** Where the wizard opens a listing: resume a draft, or edit from the details step. */
export function wizardHref(id: string, action: 'continue' | 'edit'): string {
  return action === 'continue' ? `/sell/${id}` : `/sell/${id}/details`;
}

/** The dashboard, on one tab. */
export function myListingsHref(tab: MyListingTab = 'all'): string {
  return tab === 'all' ? '/my-listings' : `/my-listings?tab=${tab}`;
}
