import { describe, expect, it } from 'vitest';
import {
  adminMfaVerifySchema,
  canAccessAdminArea,
  canChangeRole,
  canResetMfa,
  canSanctionUser,
  DEFAULT_MARKETPLACE_SETTINGS,
  maskPhone,
  totpCodeSchema,
  updateCategorySchema,
  updateMarketplaceSettingsSchema,
} from './admin.js';
import {
  type AttributeDefinition,
  checkCategoryChange,
  listingDetailsSchema,
} from './categories.js';
import { isValidSuspensionEnd, suspendUserSchema } from './moderation-admin.js';

const TOKEN = 'a'.repeat(43);

describe('admin areas', () => {
  it('gives moderators the daily work and admins everything', () => {
    expect(canAccessAdminArea('moderator', 'moderation')).toBe(true);
    expect(canAccessAdminArea('moderator', 'suspend')).toBe(true);
    expect(canAccessAdminArea('moderator', 'ban')).toBe(false);
    expect(canAccessAdminArea('moderator', 'settings')).toBe(false);
    expect(canAccessAdminArea('admin', 'ban')).toBe(true);
    expect(canAccessAdminArea('user', 'dashboard')).toBe(false);
  });
});

describe('staff rules', () => {
  const base = { actorId: 'a', targetId: 'b', currentRole: 'admin', adminCount: 2 } as const;

  it('never changes the own role and never demotes the last admin', () => {
    expect(canChangeRole({ ...base, newRole: 'user' })).toEqual({ ok: true });
    expect(canChangeRole({ ...base, targetId: 'a', newRole: 'user' })).toEqual({
      ok: false,
      code: 'admin.cannot_change_own_role',
    });
    expect(canChangeRole({ ...base, adminCount: 1, newRole: 'moderator' })).toEqual({
      ok: false,
      code: 'admin.last_admin',
    });
    expect(
      canChangeRole({ ...base, currentRole: 'user', adminCount: 1, newRole: 'admin' }),
    ).toEqual({ ok: true });
    expect(canResetMfa('a', 'a').ok).toBe(false);
    expect(canSanctionUser({ role: 'moderator' })).toEqual({
      ok: false,
      code: 'admin.staff_protected',
    });
    expect(canSanctionUser({ role: 'user' }).ok).toBe(true);
  });

  it('shows only the last 4 digits of a phone number', () => {
    expect(maskPhone('+919812345678')).toBe('+91******5678');
  });
});

describe('admin sign-in schemas', () => {
  it('accepts a 6-digit code with spaces, or a recovery code, never both', () => {
    expect(totpCodeSchema.parse(' 123 456 ')).toBe('123456');
    expect(totpCodeSchema.safeParse('12345').success).toBe(false);
    expect(adminMfaVerifySchema.safeParse({ challengeToken: TOKEN, code: '123456' }).success).toBe(
      true,
    );
    expect(
      adminMfaVerifySchema.parse({ challengeToken: TOKEN, recoveryCode: 'ABCDE-23456' }),
    ).toEqual({ challengeToken: TOKEN, recoveryCode: 'abcde-23456' });
    expect(
      adminMfaVerifySchema.safeParse({
        challengeToken: TOKEN,
        code: '123456',
        recoveryCode: 'abcde-23456',
      }).success,
    ).toBe(false);
    expect(adminMfaVerifySchema.safeParse({ challengeToken: TOKEN }).success).toBe(false);
  });
});

describe('suspensions', () => {
  it('ends in the future, at most 365 days ahead', () => {
    const now = new Date('2026-12-24T00:00:00Z');
    expect(isValidSuspensionEnd(new Date('2027-01-01T00:00:00Z'), now)).toBe(true);
    expect(isValidSuspensionEnd(new Date('2026-12-23T00:00:00Z'), now)).toBe(false);
    expect(isValidSuspensionEnd(new Date('2028-01-01T00:00:00Z'), now)).toBe(false);
    expect(suspendUserSchema.safeParse({ reason: 'spam' }).success).toBe(true);
    expect(
      suspendUserSchema.safeParse({ reason: 'spam', until: '2000-01-01T00:00:00Z' }).success,
    ).toBe(false);
  });
});

describe('settings', () => {
  it('checks ranges and keeps the renew window inside the active period', () => {
    expect(updateMarketplaceSettingsSchema.safeParse(DEFAULT_MARKETPLACE_SETTINGS).success).toBe(
      true,
    );
    expect(
      updateMarketplaceSettingsSchema.safeParse({
        ...DEFAULT_MARKETPLACE_SETTINGS,
        buyerProtectionFeeBps: 10_001,
      }).success,
    ).toBe(false);
    expect(
      updateMarketplaceSettingsSchema.safeParse({
        ...DEFAULT_MARKETPLACE_SETTINGS,
        listingActiveDays: 2,
        listingRenewWindowDays: 3,
      }).success,
    ).toBe(false);
  });
});

describe('category editor', () => {
  const label = { en: 'X', hi: 'X' };
  const fuel: AttributeDefinition = {
    key: 'fuel',
    type: 'select',
    label,
    required: true,
    filterable: true,
    options: [
      { value: 'petrol', label },
      { value: 'diesel', label },
      { value: 'cng', label },
    ],
  };
  const before = { slug: 'cars', parentId: 'p', attributeSchema: [fuel] };

  it('refuses locked changes and allows the free ones', () => {
    const relabelled: AttributeDefinition = {
      ...fuel,
      label: { en: 'Fuel type', hi: 'ईंधन' },
      required: false,
      options: [...fuel.options.slice(0, 2), { value: 'cng', label, deprecated: true }],
    };
    expect(checkCategoryChange(before, { ...before, attributeSchema: [relabelled] })).toEqual([]);
    expect(
      checkCategoryChange(before, {
        slug: 'motor-cars',
        parentId: 'q',
        attributeSchema: [{ ...fuel, options: fuel.options.slice(0, 2) }],
      }),
    ).toEqual([
      { kind: 'slug_changed' },
      { kind: 'parent_changed' },
      { kind: 'option_removed', key: 'fuel', value: 'cng' },
    ]);
    expect(
      checkCategoryChange(before, {
        ...before,
        attributeSchema: [{ key: 'fuel', type: 'text', label, required: false, filterable: false }],
      }),
    ).toEqual([{ kind: 'field_type_changed', key: 'fuel' }]);
    expect(checkCategoryChange(before, { ...before, attributeSchema: [] })).toEqual([
      { kind: 'field_removed', key: 'fuel' },
    ]);
    expect(updateCategorySchema.safeParse({ slug: 'new-slug' }).success).toBe(false);
  });

  it('refuses a deprecated option for new values but keeps it on existing listings', () => {
    const fields = [
      {
        ...fuel,
        options: [...fuel.options.slice(0, 2), { value: 'cng', label, deprecated: true }],
      },
    ];
    expect(listingDetailsSchema(fields).safeParse({ fuel: 'cng' }).success).toBe(false);
    expect(
      listingDetailsSchema(fields, { previous: { fuel: 'cng' } }).safeParse({ fuel: 'cng' })
        .success,
    ).toBe(true);
    expect(listingDetailsSchema(fields).safeParse({ fuel: 'petrol' }).success).toBe(true);
  });
});
