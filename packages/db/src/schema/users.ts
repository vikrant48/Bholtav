import { sql } from 'drizzle-orm';
import { check, index, pgTable, text } from 'drizzle-orm/pg-core';
import { auditTimestamps, citext, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { accountStatusEnum, userRoleEnum } from './enums.js';

/**
 * Accounts. A user signs in with any of: phone OTP, email + password, Google, Apple.
 * Private: phone, email and the sign-in identifiers are never sent to other users.
 * Deleting an account sets status 'deleted', removes the personal data and keeps the row.
 */
export const users = pgTable(
  'users',
  {
    id: uuidV7PrimaryKey(),
    /** E.164 Indian mobile (`+91XXXXXXXXXX`), as produced by `indianMobileSchema`. */
    phone: text('phone').unique('users_phone_key'),
    phoneVerifiedAt: timestamptz('phone_verified_at'),
    email: citext('email').unique('users_email_key'),
    emailVerifiedAt: timestamptz('email_verified_at'),
    /** Argon2id hash (PHC string). Null for accounts without a password. */
    passwordHash: text('password_hash'),
    /** `sub` claim of the Google ID token. */
    googleSubject: text('google_subject').unique('users_google_subject_key'),
    /** `sub` claim of the Apple ID token. */
    appleSubject: text('apple_subject').unique('users_apple_subject_key'),
    role: userRoleEnum('role').notNull().default('user'),
    status: accountStatusEnum('status').notNull().default('active'),
    /** When a moderator suspended the account (Step 19); cleared when unsuspended. */
    suspendedAt: timestamptz('suspended_at'),
    /** The moderator's internal reason (never shown to other users). */
    suspensionReason: text('suspension_reason'),
    /**
     * End of a temporary suspension (Step 20; at most 365 days): the worker lifts the suspension
     * once it has passed. Null: suspended until a moderator lifts it.
     */
    suspendedUntil: timestamptz('suspended_until'),
    /** When an admin banned the account for good (Step 20); cleared when unbanned. */
    bannedAt: timestamptz('banned_at'),
    /** The admin's internal reason for the ban (never shown to other users). */
    banReason: text('ban_reason'),
    ...auditTimestamps(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    check('users_phone_e164_check', sql`${t.phone} ~ '^\\+91[6-9][0-9]{9}$'`),
    check('users_email_length_check', sql`char_length(${t.email}) BETWEEN 3 AND 254`),
    check('users_password_hash_check', sql`${t.passwordHash} LIKE '$argon2id$%'`),
    check(
      'users_subject_length_check',
      sql`char_length(${t.googleSubject}) <= 255 AND char_length(${t.appleSubject}) <= 255`,
    ),
    // A live account can always sign in; a deleted one has no personal data left.
    check(
      'users_sign_in_method_check',
      sql`${t.status} = 'deleted' OR num_nonnulls(${t.phone}, ${t.email}, ${t.googleSubject}, ${t.appleSubject}) > 0`,
    ),
    check(
      'users_deleted_check',
      sql`(${t.status} = 'deleted') = (${t.deletedAt} IS NOT NULL)
        AND (${t.status} <> 'deleted' OR num_nonnulls(${t.phone}, ${t.email}, ${t.passwordHash}, ${t.googleSubject}, ${t.appleSubject}) = 0)`,
    ),
    // Suspension details only while suspended (a deleted account may keep them, as a record).
    check(
      'users_suspension_check',
      sql`(${t.suspendedAt} IS NULL) = (${t.suspensionReason} IS NULL)
        AND (${t.suspendedAt} IS NULL OR ${t.status} IN ('suspended', 'deleted'))
        AND (${t.suspensionReason} IS NULL OR char_length(${t.suspensionReason}) BETWEEN 1 AND 2000)`,
    ),
    // A suspension end only for a suspension, after its start. Compared as text: 'banned' was
    // added to account_status in the same migration (0019) and cannot be used as a value there.
    check(
      'users_suspended_until_check',
      sql`${t.suspendedUntil} IS NULL OR (${t.suspendedAt} IS NOT NULL AND ${t.suspendedUntil} > ${t.suspendedAt})`,
    ),
    // Ban details exactly while banned (a deleted account may keep them, as a record).
    check(
      'users_ban_check',
      sql`(${t.bannedAt} IS NULL) = (${t.banReason} IS NULL)
        AND (${t.bannedAt} IS NULL OR ${t.status}::text IN ('banned', 'deleted'))
        AND (${t.status}::text <> 'banned' OR ${t.bannedAt} IS NOT NULL)
        AND (${t.banReason} IS NULL OR char_length(${t.banReason}) BETWEEN 1 AND 2000)`,
    ),
    check(
      'users_verified_check',
      sql`(${t.phoneVerifiedAt} IS NULL OR ${t.phone} IS NOT NULL)
        AND (${t.emailVerifiedAt} IS NULL OR ${t.email} IS NOT NULL)`,
    ),
    // Admin panel (Step 20): newest users, staff list, user search by email prefix and by the last
    // digits of a phone number, and the worker's job that lifts expired suspensions.
    index('users_created_at_idx').on(t.createdAt, t.id),
    index('users_staff_idx')
      .on(t.role)
      .where(sql`${t.role} <> 'user'`),
    index('users_email_prefix_idx').using('btree', sql`lower(${t.email}::text) text_pattern_ops`),
    index('users_phone_suffix_idx').using('btree', sql`reverse(${t.phone}) text_pattern_ops`),
    index('users_suspended_until_idx')
      .on(t.suspendedUntil)
      .where(sql`${t.suspendedUntil} IS NOT NULL`),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
