import {
  AuthErrorCode,
  CategoryErrorCode,
  itemConditionSchema,
  ListingErrorCode,
  listingStatusSchema,
  MediaErrorCode,
  SELL_STEPS,
  SUPPORTED_LANGUAGES,
  ValidationMessage,
} from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { sharedCatalogs } from './catalogs.js';
import { en } from './en.js';

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const placeholders = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '').sort();

describe('shared catalogs', () => {
  it('has a catalog for every supported language, with exactly the English keys', () => {
    const englishKeys = Object.keys(en).sort();
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.keys(sharedCatalogs[language]).sort()).toEqual(englishKeys);
    }
  });

  it('has no empty text and keeps the same {{placeholders}} in every language', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      for (const [key, text] of Object.entries(sharedCatalogs[language])) {
        expect(text.trim(), `${language} ${key}`).not.toBe('');
        expect(placeholders(text), `${language} ${key}`).toEqual(
          placeholders(en[key as keyof typeof en]),
        );
      }
    }
  });

  it('has text for every validation and auth code the API can return', () => {
    const codes = [
      ...Object.values(ValidationMessage),
      ...Object.values(AuthErrorCode),
      ...Object.values(CategoryErrorCode),
      ...Object.values(MediaErrorCode),
      ...Object.values(ListingErrorCode),
      'profile.not_found',
    ];
    for (const code of codes) expect(Object.hasOwn(en, code), code).toBe(true);
  });

  it('has text for every sell step, listing status, condition and My listings tab', () => {
    const LISTING_STATUSES = listingStatusSchema.options;
    const ITEM_CONDITIONS = itemConditionSchema.options;
    const keys = [
      ...SELL_STEPS.map((step) => `sell.step.${step}`),
      ...LISTING_STATUSES.map((status) => `listing.status.${status}`),
      ...ITEM_CONDITIONS.map((condition) => `listing.condition.${condition}`),
      ...ITEM_CONDITIONS.map((condition) => `sell.details.condition_hint.${condition}`),
      ...[
        'all',
        'draft',
        'pending_review',
        'active',
        'reserved',
        'sold',
        'expired',
        'rejected',
      ].flatMap((tab) => [`myListings.tab.${tab}`, `myListings.empty.${tab}`]),
    ];
    for (const key of keys) expect(Object.hasOwn(en, key), key).toBe(true);
  });

  it('really is Hindi (Devanagari) in the Hindi catalog', () => {
    expect(sharedCatalogs.hi['auth.login.title']).toMatch(/[\u0900-\u097F]/);
  });
});
