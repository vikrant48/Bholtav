import type { ListingStatus } from '@bholtav/api-client';
import { describe, expect, it } from 'vitest';
import { makeSummary } from '@/test-utils/listings';
import {
  canRenew,
  isMyListingTab,
  myListingActions,
  myListingsHref,
  wizardHref,
} from './my-listings';

const now = new Date('2026-12-20T12:00:00.000Z');
const inDays = (days: number) => new Date(now.getTime() + days * 24 * 3600_000).toISOString();

describe('my listings', () => {
  it('knows its tabs', () => {
    expect(isMyListingTab('pending_review')).toBe(true);
    expect(isMyListingTab('archived')).toBe(false);
    expect(isMyListingTab(undefined)).toBe(false);
    expect(myListingsHref()).toBe('/my-listings');
    expect(myListingsHref('draft')).toBe('/my-listings?tab=draft');
  });

  it('offers the actions each status allows', () => {
    const actions = (status: ListingStatus, expiresAt?: string) =>
      myListingActions(makeSummary({ status, expiresAt: expiresAt ?? null }), now);
    expect(actions('draft')).toEqual(['continue', 'delete_draft']);
    expect(actions('rejected')).toEqual(['continue', 'remove']);
    expect(actions('pending_review')).toEqual(['edit', 'remove']);
    expect(actions('active', inDays(20))).toEqual(['edit', 'mark_sold', 'remove']);
    expect(actions('active', inDays(2))).toEqual(['edit', 'mark_sold', 'renew', 'remove']);
    expect(actions('expired', inDays(-1))).toEqual(['edit', 'renew', 'remove']);
    expect(actions('reserved')).toEqual([]);
    expect(actions('sold')).toEqual(['remove']);
    expect(actions('archived')).toEqual([]);
  });

  it('renews expired listings and active ones within the renew window', () => {
    expect(canRenew({ status: 'expired', expiresAt: null }, now)).toBe(true);
    expect(canRenew({ status: 'active', expiresAt: inDays(3) }, now)).toBe(true);
    expect(canRenew({ status: 'active', expiresAt: inDays(3.5) }, now)).toBe(false);
    expect(canRenew({ status: 'active', expiresAt: null }, now)).toBe(false);
    expect(canRenew({ status: 'draft', expiresAt: inDays(1) }, now)).toBe(false);
  });

  it('links continue to the resume page and edit to the details step', () => {
    expect(wizardHref('abc', 'continue')).toBe('/sell/abc');
    expect(wizardHref('abc', 'edit')).toBe('/sell/abc/details');
  });
});
