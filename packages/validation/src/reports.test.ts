import { describe, expect, it } from 'vitest';
import { createReportSchema } from './reports.js';

const LISTING_ID = '01890a5d-ac96-774b-bcce-b302099a8057';
const USER_ID = '01890a5d-ac96-774b-bcce-b302099a8058';

describe('createReportSchema', () => {
  it('accepts a listing report and a user report with details', () => {
    expect(
      createReportSchema.safeParse({
        targetType: 'listing',
        listingId: LISTING_ID,
        reason: 'scam',
        description: '  Asked me to pay on 98765 43210 first  ',
      }).data,
    ).toEqual({
      targetType: 'listing',
      listingId: LISTING_ID,
      reason: 'scam',
      description: 'Asked me to pay on 98765 43210 first',
    });
    expect(
      createReportSchema.safeParse({ targetType: 'user', userId: USER_ID, reason: 'harassment' })
        .success,
    ).toBe(true);
  });

  it('needs exactly one target that matches the target type', () => {
    for (const body of [
      { targetType: 'listing', reason: 'scam' },
      { targetType: 'listing', listingId: LISTING_ID, userId: USER_ID, reason: 'scam' },
      { targetType: 'user', listingId: LISTING_ID, reason: 'scam' },
    ]) {
      const result = createReportSchema.safeParse(body);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('validation.report.target_invalid');
    }
  });

  it('refuses reasons that do not fit the target and too long descriptions', () => {
    expect(
      createReportSchema.safeParse({ targetType: 'user', userId: USER_ID, reason: 'already_sold' })
        .success,
    ).toBe(false);
    const long = createReportSchema.safeParse({
      targetType: 'listing',
      listingId: LISTING_ID,
      reason: 'other',
      description: 'x'.repeat(1001),
    });
    expect(long.error?.issues[0]?.message).toBe('validation.report.description_too_long');
  });
});
