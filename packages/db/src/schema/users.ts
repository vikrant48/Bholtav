import { sql } from 'drizzle-orm';
import { check, pgTable, text } from 'drizzle-orm/pg-core';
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
    check(
      'users_verified_check',
      sql`(${t.phoneVerifiedAt} IS NULL OR ${t.phone} IS NOT NULL)
        AND (${t.emailVerifiedAt} IS NULL OR ${t.email} IS NOT NULL)`,
    ),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
