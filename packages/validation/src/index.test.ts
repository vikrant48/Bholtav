import { describe, expect, it } from 'vitest';
import * as validation from './index.js';

describe('public API', () => {
  it('exports exactly the documented names', () => {
    expect(Object.keys(validation).sort()).toEqual(
      [
        'DEFAULT_PAGE_SIZE',
        'MAX_CURSOR_LENGTH',
        'MAX_EMAIL_LENGTH',
        'MAX_PAGE_SIZE',
        'MAX_PRICE_PAISE',
        'MAX_REPORTED_ISSUES',
        'MIN_PRICE_PAISE',
        'PAISE_PER_RUPEE',
        'ValidationMessage',
        'accountStatusSchema',
        'amountPaiseSchema',
        'coordinatesQuerySchema',
        'coordinatesSchema',
        'createCursorCodec',
        'cursorPageSchema',
        'cursorSchema',
        'dealMethodSchema',
        'dependencyCheckSchema',
        'devicePlatformSchema',
        'e164IndianMobileSchema',
        'emailSchema',
        'formatInr',
        'healthResponseSchema',
        'indianMobileSchema',
        'isValidationMessageKey',
        'itemConditionSchema',
        'latitudeSchema',
        'listingStatusSchema',
        'longitudeSchema',
        'normalizeIndianMobile',
        'offerStatusSchema',
        'orderStatusSchema',
        'paginationQuerySchema',
        'paiseToRupees',
        'priceInputRupeesSchema',
        'priceSchema',
        'rupeesToPaise',
        'userRoleSchema',
        'validationErrorResponseSchema',
        'validationIssueSchema',
      ].sort(),
    );
  });
});
