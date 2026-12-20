import { eventAffectsIndex } from './search.processor.js';

describe('eventAffectsIndex', () => {
  it('handles events of listings that are or were active', () => {
    expect(eventAffectsIndex({ status: 'active', previousStatus: 'pending_review' })).toBe(true);
    expect(eventAffectsIndex({ status: 'active', previousStatus: 'active' })).toBe(true);
    expect(eventAffectsIndex({ status: 'sold', previousStatus: 'active' })).toBe(true);
    expect(eventAffectsIndex({ status: 'expired', previousStatus: 'active' })).toBe(true);
    expect(eventAffectsIndex({ status: 'active', previousStatus: 'expired' })).toBe(true);
  });

  it('skips draft autosaves, reviews and changes of listings that were never active', () => {
    expect(eventAffectsIndex({ status: 'draft', previousStatus: 'draft' })).toBe(false);
    expect(eventAffectsIndex({ status: 'rejected', previousStatus: 'pending_review' })).toBe(false);
    expect(eventAffectsIndex({ status: 'archived', previousStatus: 'expired' })).toBe(false);
    expect(eventAffectsIndex({ status: 'sold', previousStatus: 'reserved' })).toBe(false);
    expect(eventAffectsIndex({})).toBe(false);
  });
});
