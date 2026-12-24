import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { users } from './users.js';

/*
 * Two-factor sign-in of the admin panel (Step 20, user decision: authenticator app, TOTP RFC 6238,
 * SHA-1, 30 s steps, 6 digits). Migration 0019_admin.
 *
 * - `staff_mfa`: one row per moderator / admin. The TOTP secret is stored ENCRYPTED by the API
 *   (AES-256-GCM, key from ADMIN_MFA_ENCRYPTION_KEY): never in plain text, never logged.
 *   `enabled_at` is set once the first code was confirmed; until then the row is a pending setup
 *   that a new sign-in replaces. `last_used_step` refuses a code of an already used time step.
 * - `staff_recovery_codes`: the 10 one-time recovery codes of a setup, only their hashes. A new
 *   setup (or an admin's 2FA reset) deletes the old ones.
 */

export const staffMfa = pgTable(
  'staff_mfa',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** AES-256-GCM ciphertext of the TOTP secret (format owned by the API: version, IV, tag, data). */
    secretCiphertext: text('secret_ciphertext').notNull(),
    /** Set when the first code was confirmed (2FA on). Null: setup not finished. */
    enabledAt: timestamptz('enabled_at'),
    /** The TOTP time step (Unix time / 30 s) of the last accepted code: a code is used once. */
    lastUsedStep: bigint('last_used_step', { mode: 'number' }),
    ...auditTimestamps(),
  },
  (t) => [
    check(
      'staff_mfa_secret_ciphertext_check',
      sql`char_length(${t.secretCiphertext}) BETWEEN 16 AND 512`,
    ),
    check(
      'staff_mfa_last_used_step_check',
      sql`${t.lastUsedStep} IS NULL OR (${t.lastUsedStep} > 0 AND ${t.enabledAt} IS NOT NULL)`,
    ),
  ],
);

export type StaffMfaRow = typeof staffMfa.$inferSelect;
export type NewStaffMfaRow = typeof staffMfa.$inferInsert;

export const staffRecoveryCodes = pgTable(
  'staff_recovery_codes',
  {
    id: uuidV7PrimaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hash of the code (format owned by the API, e.g. HMAC-SHA-256 hex). The code is shown once. */
    codeHash: text('code_hash').notNull(),
    /** Set when the code was used to sign in (each code works once). */
    usedAt: timestamptz('used_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('staff_recovery_codes_user_id_idx').on(t.userId),
    check(
      'staff_recovery_codes_code_hash_check',
      sql`char_length(${t.codeHash}) BETWEEN 16 AND 255`,
    ),
  ],
);

export type StaffRecoveryCodeRow = typeof staffRecoveryCodes.$inferSelect;
export type NewStaffRecoveryCodeRow = typeof staffRecoveryCodes.$inferInsert;
