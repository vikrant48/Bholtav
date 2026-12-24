import { DEAL_METHODS, ORDER_STATUSES, type UserRole } from '@bholtav/shared-types';
import { z } from 'zod';
import { loginPasswordSchema } from './auth.js';
import { marketplaceSettingsSchema } from './bargaining.js';
import {
  attributeDefinitionSchema,
  attributeSchemaSchema,
  categorySlugSchema,
  localizedTextSchema,
} from './categories.js';
import { emailSchema } from './email.js';
import { accountStatusSchema, listingStatusSchema, userRoleSchema } from './enums.js';
import { ValidationMessage } from './messages.js';
import {
  BANNED_TERM_CATEGORIES,
  BANNED_TERM_SEVERITIES,
  MAX_BANNED_TERM_LENGTH,
} from './moderation-text.js';
import { isModerationSettingsConsistent, moderationSettingsShape } from './moderation.js';
import {
  PAYMENT_EVENT_KINDS,
  PAYOUT_ACCOUNT_STATUSES,
  REFUND_STATUSES,
  supportTicketSchema,
  TICKET_OUTCOMES,
} from './orders.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';
import { REPORT_REASONS, REPORT_STATUSES, REPORT_TARGET_TYPES } from './reports.js';
import { trustSummarySchema } from './trust.js';

/*
 * The admin panel (Step 20, apps/admin). Every endpoint lives under /v1/admin and needs an admin
 * panel session (device platform `admin`, signed in with a password AND an authenticator code)
 * plus the role of the area (`canAccessAdminArea`). Every action writes an audit log entry
 * (`ADMIN_AUDIT_ACTIONS`).
 *
 * The panel UI is English only (internal tool, user decision), so these schemas carry no
 * translated texts. Staff still never get the hidden minimum price, exact locations, full phone
 * numbers, or the full PAN / bank account number through these views.
 */

const timestampSchema = z.iso.datetime({ offset: true });

// ── Constants ───────────────────────────────────────────────────────────────

/** Admin sessions end this many hours after the sign-in, whatever happens (user decision). */
export const ADMIN_SESSION_MAX_HOURS = 8;
/** Admin sessions end after this many minutes without a refresh (user decision). */
export const ADMIN_SESSION_IDLE_MINUTES = 30;
/** The admin panel's refresh token cookie (httpOnly, Secure, SameSite=Strict). */
export const ADMIN_REFRESH_COOKIE = 'bholtav_admin_refresh';
/** Path of the admin refresh cookie (only sent to the admin auth endpoints). */
export const ADMIN_REFRESH_COOKIE_PATH = '/v1/admin/auth';
/** A sign-in challenge (between the password and the code) is valid this long. */
export const ADMIN_CHALLENGE_TTL_SECONDS = 300;
/** Wrong codes allowed per challenge. */
export const ADMIN_CHALLENGE_MAX_ATTEMPTS = 5;
/** TOTP (RFC 6238): 30-second steps, 6 digits, SHA-1; one step of clock drift accepted each way. */
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_DRIFT_STEPS = 1;
/** Issuer shown in the authenticator app. */
export const TOTP_ISSUER = 'Bholtav Admin';
/** One-time recovery codes created with a 2FA setup (shown once, stored hashed). */
export const RECOVERY_CODE_COUNT = 10;
/** A recovery code: two groups of 5 base32 characters (`abcde-23456`), case-insensitive. */
export const RECOVERY_CODE_PATTERN = /^[a-z2-7]{5}-[a-z2-7]{5}$/;
/** The admin dashboard and navigation refresh their open counts this often (ms). */
export const ADMIN_COUNTS_REFRESH_MS = 60_000;

// ── Roles and areas ─────────────────────────────────────────────────────────

/** Roles that can use the admin panel. */
export const STAFF_ROLES = ['moderator', 'admin'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function isStaffRole(role: UserRole): role is StaffRole {
  return role === 'moderator' || role === 'admin';
}

/** Sections of the admin panel; each needs the roles in `ADMIN_AREA_ROLES`. */
export const ADMIN_AREAS = [
  'dashboard',
  'moderation',
  'reports',
  'users',
  'suspend',
  'disputes',
  'reviews',
  'ban',
  'payouts',
  'categories',
  'settings',
  'banned_terms',
  'staff',
  'audit_logs',
] as const;
export type AdminArea = (typeof ADMIN_AREAS)[number];

/**
 * Who may use each area (user decision): moderators run the day-to-day work (dashboard, queue,
 * reports, users, suspensions, disputes, reviews); admins can do all of that plus bans, payouts,
 * categories, settings, banned terms, staff and the audit log. Roles are an explicit list (no
 * hierarchy), like `@Roles(...)` in the API.
 */
export const ADMIN_AREA_ROLES: Readonly<Record<AdminArea, readonly StaffRole[]>> = {
  dashboard: ['moderator', 'admin'],
  moderation: ['moderator', 'admin'],
  reports: ['moderator', 'admin'],
  users: ['moderator', 'admin'],
  suspend: ['moderator', 'admin'],
  disputes: ['moderator', 'admin'],
  reviews: ['moderator', 'admin'],
  ban: ['admin'],
  payouts: ['admin'],
  categories: ['admin'],
  settings: ['admin'],
  banned_terms: ['admin'],
  staff: ['admin'],
  audit_logs: ['admin'],
};

export function canAccessAdminArea(role: UserRole, area: AdminArea): boolean {
  return isStaffRole(role) && ADMIN_AREA_ROLES[area].includes(role);
}

// ── Error codes ─────────────────────────────────────────────────────────────

/** Error codes of the admin sign-in. */
export const AdminAuthErrorCode = {
  /** Wrong email or password, or not a staff account (the same answer for both). */
  InvalidCredentials: 'auth.invalid_credentials',
  /** The sign-in challenge is unknown, expired or used up: start again with the password. */
  ChallengeInvalid: 'admin.challenge_invalid',
  /** The authenticator or recovery code is wrong (or its time step was already used). */
  CodeInvalid: 'admin.mfa_code_invalid',
  /** An /v1/admin route needs an admin panel session with 2FA (403). */
  SessionRequired: 'admin.session_required',
  TooManyAttempts: 'rate_limit.exceeded',
} as const;
export type AdminAuthErrorCode = (typeof AdminAuthErrorCode)[keyof typeof AdminAuthErrorCode];

/** Error codes of the admin actions. */
export const AdminErrorCode = {
  /** The category change touches a locked part (slug, parent, field key/type, option value). */
  CategoryLockedChange: 'admin.category_locked_change',
  /** The slug is already used by another category. */
  CategorySlugTaken: 'admin.category_slug_taken',
  /** The parent does not exist or is itself a sub-category (two levels only). */
  CategoryParentInvalid: 'admin.category_parent_invalid',
  /** A ban is refused while the user has an open order (resolve the orders first). */
  UserHasOpenOrders: 'admin.user_has_open_orders',
  /** Staff cannot change their own role or reset their own 2FA. */
  CannotChangeOwnRole: 'admin.cannot_change_own_role',
  /** The last admin cannot be demoted. */
  LastAdmin: 'admin.last_admin',
  /** Staff accounts cannot be suspended or banned until they are demoted. */
  StaffProtected: 'admin.staff_protected',
  /** The user is not in the state the action needs (e.g. unban of an account that is not banned). */
  InvalidUserState: 'admin.invalid_user_state',
  /** A banned term with the same normalized text exists. */
  BannedTermExists: 'admin.banned_term_exists',
  /** No such banned term. */
  BannedTermNotFound: 'admin.banned_term_not_found',
  /** No such category (admin editor). */
  CategoryNotFound: 'admin.category_not_found',
} as const;
export type AdminErrorCode = (typeof AdminErrorCode)[keyof typeof AdminErrorCode];

/**
 * `action` of the admin audit log entries (dotted lowercase, `admin.<thing>`). Every admin or
 * moderator action writes one, in the transaction of the change where there is one.
 */
export const ADMIN_AUDIT_ACTIONS = {
  SignIn: 'admin.sign_in',
  SignInFailed: 'admin.sign_in_failed',
  MfaSetupStarted: 'admin.mfa_setup_started',
  MfaEnabled: 'admin.mfa_enabled',
  MfaFailed: 'admin.mfa_failed',
  RecoveryCodeUsed: 'admin.recovery_code_used',
  SignOut: 'admin.sign_out',
  StaffCreated: 'admin.staff_created',
  StaffRoleChanged: 'admin.staff_role_changed',
  StaffMfaReset: 'admin.staff_mfa_reset',
  UserSuspended: 'admin.user_suspended',
  UserUnsuspended: 'admin.user_unsuspended',
  UserBanned: 'admin.user_banned',
  UserUnbanned: 'admin.user_unbanned',
  CaseResolved: 'admin.case_resolved',
  TicketResolved: 'admin.support_ticket_resolved',
  ReviewHidden: 'admin.review_hidden',
  CategoryCreated: 'admin.category_created',
  CategoryUpdated: 'admin.category_updated',
  MarketplaceSettingsUpdated: 'admin.marketplace_settings_updated',
  ModerationSettingsUpdated: 'admin.moderation_settings_updated',
  BannedTermCreated: 'admin.banned_term_created',
  BannedTermUpdated: 'admin.banned_term_updated',
} as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[keyof typeof ADMIN_AUDIT_ACTIONS];

// ── Admin sign-in ───────────────────────────────────────────────────────────

/** A sign-in challenge token: 32 random bytes, base64url without padding (43 characters). */
export const adminChallengeTokenSchema = z
  .string({ error: AdminAuthErrorCode.ChallengeInvalid })
  .regex(/^[A-Za-z0-9_-]{43}$/, { error: AdminAuthErrorCode.ChallengeInvalid });

/** A 6-digit authenticator code (spaces around and inside are removed: `123 456`). */
export const totpCodeSchema = z
  .string({ error: ValidationMessage.AdminCodeInvalid })
  .transform((value) => value.replace(/\s+/g, ''))
  .pipe(
    z.string().regex(new RegExp(`^[0-9]{${String(TOTP_DIGITS)}}$`), {
      error: ValidationMessage.AdminCodeInvalid,
    }),
  );

/** A recovery code (spaces removed, lowercased). */
export const recoveryCodeSchema = z
  .string({ error: ValidationMessage.AdminCodeInvalid })
  .transform((value) => value.replace(/\s+/g, '').toLowerCase())
  .pipe(z.string().regex(RECOVERY_CODE_PATTERN, { error: ValidationMessage.AdminCodeInvalid }));

/** POST /v1/admin/auth/login. */
export const adminLoginSchema = z
  .strictObject({ email: emailSchema, password: loginPasswordSchema })
  .meta({ id: 'AdminLoginRequest' });
export type AdminLoginRequest = z.output<typeof adminLoginSchema>;

/**
 * Answer to a correct password of a staff account: set up 2FA first (`mfa_setup`: the otpauth URI
 * for the QR code and the secret to type in by hand) or enter a code (`mfa`).
 */
export const adminLoginResultSchema = z
  .discriminatedUnion('step', [
    z.object({
      step: z.literal('mfa_setup'),
      challengeToken: z.string(),
      /** `otpauth://totp/...` for the QR code. */
      otpauthUri: z.string(),
      /** The base32 secret (for typing into the authenticator app). Shown once. */
      secret: z.string(),
    }),
    z.object({ step: z.literal('mfa'), challengeToken: z.string() }),
  ])
  .meta({ id: 'AdminLoginResult' });
export type AdminLoginResult = z.output<typeof adminLoginResultSchema>;

/** POST /v1/admin/auth/mfa/setup: the first code from the authenticator app. */
export const adminMfaSetupConfirmSchema = z
  .strictObject({ challengeToken: adminChallengeTokenSchema, code: totpCodeSchema })
  .meta({ id: 'AdminMfaSetupConfirmRequest' });
export type AdminMfaSetupConfirmRequest = z.output<typeof adminMfaSetupConfirmSchema>;

/** POST /v1/admin/auth/mfa/verify: an authenticator code OR a recovery code (exactly one). */
export const adminMfaVerifySchema = z
  .strictObject({
    challengeToken: adminChallengeTokenSchema,
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .refine((value) => (value.code === undefined) !== (value.recoveryCode === undefined), {
    path: ['code'],
    error: ValidationMessage.AdminCodeInvalid,
  })
  .meta({ id: 'AdminMfaVerifyRequest' });
export type AdminMfaVerifyRequest = z.output<typeof adminMfaVerifySchema>;

/** Admin access token (the refresh token is only in the `bholtav_admin_refresh` cookie). */
export const adminSessionSchema = z
  .object({ accessToken: z.string(), accessTokenExpiresAt: timestampSchema })
  .meta({ id: 'AdminSession' });
export type AdminSession = z.output<typeof adminSessionSchema>;

export const adminSessionResultSchema = z
  .object({ session: adminSessionSchema })
  .meta({ id: 'AdminSessionResult' });
export type AdminSessionResult = z.output<typeof adminSessionResultSchema>;

/** After the 2FA setup: the session and the recovery codes (shown once). */
export const adminMfaSetupResultSchema = z
  .object({ session: adminSessionSchema, recoveryCodes: z.array(z.string()) })
  .meta({ id: 'AdminMfaSetupResult' });
export type AdminMfaSetupResult = z.output<typeof adminMfaSetupResultSchema>;

/** GET /v1/admin/auth/me. */
export const adminMeSchema = z
  .object({
    id: z.uuid(),
    email: z.string().nullable(),
    displayName: z.string().nullable(),
    role: z.enum(STAFF_ROLES),
    mfaEnabled: z.boolean(),
  })
  .meta({ id: 'AdminMe' });
export type AdminMe = z.output<typeof adminMeSchema>;

// ── Staff ───────────────────────────────────────────────────────────────────

export type StaffRuleResult =
  { readonly ok: true } | { readonly ok: false; readonly code: AdminErrorCode };

/**
 * Whether an admin may set a user's role (user decision): never their own role, and never demote
 * the last admin. `adminCount` = admins right now (counted under a lock by the caller).
 */
export function canChangeRole(input: {
  readonly actorId: string;
  readonly targetId: string;
  readonly currentRole: UserRole;
  readonly newRole: UserRole;
  readonly adminCount: number;
}): StaffRuleResult {
  if (input.actorId === input.targetId) {
    return { ok: false, code: AdminErrorCode.CannotChangeOwnRole };
  }
  if (input.currentRole === 'admin' && input.newRole !== 'admin' && input.adminCount <= 1) {
    return { ok: false, code: AdminErrorCode.LastAdmin };
  }
  return { ok: true };
}

/** Whether an admin may reset a staff member's 2FA: not their own (sign in and set it up again). */
export function canResetMfa(actorId: string, targetId: string): StaffRuleResult {
  return actorId === targetId
    ? { ok: false, code: AdminErrorCode.CannotChangeOwnRole }
    : { ok: true };
}

/** Staff cannot be suspended or banned until demoted (user decision). */
export function canSanctionUser(target: { readonly role: UserRole }): StaffRuleResult {
  return isStaffRole(target.role)
    ? { ok: false, code: AdminErrorCode.StaffProtected }
    : { ok: true };
}

/** A staff member in GET /v1/admin/staff. */
export const staffMemberSchema = z
  .object({
    id: z.uuid(),
    email: z.string().nullable(),
    displayName: z.string().nullable(),
    role: z.enum(STAFF_ROLES),
    mfaEnabled: z.boolean(),
    createdAt: timestampSchema,
  })
  .meta({ id: 'StaffMember' });
export type StaffMember = z.output<typeof staffMemberSchema>;

export const staffListSchema = z
  .object({ items: z.array(staffMemberSchema) })
  .meta({ id: 'StaffList' });
export type StaffList = z.output<typeof staffListSchema>;

/** PUT /v1/admin/staff/{userId}/role. */
export const setStaffRoleSchema = z
  .strictObject({ role: userRoleSchema }, { error: ValidationMessage.Invalid })
  .meta({ id: 'SetStaffRoleRequest' });
export type SetStaffRoleRequest = z.output<typeof setStaffRoleSchema>;

// ── Users ───────────────────────────────────────────────────────────────────

/** A phone number with all but the last 4 digits hidden (`+91******1234`). */
export function maskPhone(phone: string): string {
  if (phone.length <= 4) return '*'.repeat(phone.length);
  const visibleStart = phone.startsWith('+91') ? 3 : 0;
  return `${phone.slice(0, visibleStart)}${'*'.repeat(phone.length - visibleStart - 4)}${phone.slice(-4)}`;
}

const noteText = z
  .string({ error: ValidationMessage.ModerationNoteInvalid })
  .trim()
  .min(1, { error: ValidationMessage.ModerationNoteInvalid })
  .max(2000, { error: ValidationMessage.ModerationNoteInvalid });

/**
 * GET /v1/admin/users query. `q` matches a user ID (exact), an email (exact, or its beginning), a
 * phone number (exact, or its last digits: at least 4) or the beginning of a display name.
 */
export const adminUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string({ error: ValidationMessage.Invalid }).trim().min(1).max(100).optional(),
  status: accountStatusSchema.optional(),
  role: userRoleSchema.optional(),
});
export type AdminUsersQuery = z.output<typeof adminUsersQuerySchema>;

/** A user in the admin search results. */
export const adminUserSummarySchema = z
  .object({
    id: z.uuid(),
    displayName: z.string().nullable(),
    avatarUrl: z.url().nullable(),
    email: z.string().nullable(),
    /** Last 4 digits only (`maskPhone`). */
    phoneMasked: z.string().nullable(),
    role: userRoleSchema,
    status: accountStatusSchema,
    createdAt: timestampSchema,
    suspendedUntil: timestampSchema.nullable(),
  })
  .meta({ id: 'AdminUserSummary' });
export type AdminUserSummary = z.output<typeof adminUserSummarySchema>;

export const adminUsersPageSchema = cursorPageSchema(adminUserSummarySchema).meta({
  id: 'AdminUsersPage',
});
export type AdminUsersPage = z.output<typeof adminUsersPageSchema>;

/** An audit log entry (no secrets, no full PAN / bank account / phone in `metadata`). */
export const auditLogEntrySchema = z
  .object({
    id: z.uuid(),
    createdAt: timestampSchema,
    actorType: z.enum(['user', 'admin', 'system']),
    actorUserId: z.uuid().nullable(),
    action: z.string(),
    entityType: z.string().nullable(),
    entityId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    requestId: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'AuditLogEntry' });
export type AuditLogEntry = z.output<typeof auditLogEntrySchema>;

/** GET /v1/admin/users/{id}. */
export const adminUserDetailSchema = adminUserSummarySchema
  .extend({
    phoneVerified: z.boolean(),
    emailVerified: z.boolean(),
    suspendedAt: timestampSchema.nullable(),
    suspensionReason: z.string().nullable(),
    bannedAt: timestampSchema.nullable(),
    banReason: z.string().nullable(),
    /** Null: no Trust Score computed yet. */
    trust: trustSummarySchema.nullable(),
    /** Payout account status (Secure Pay KYC), null when none. */
    payoutStatus: z.enum(PAYOUT_ACCOUNT_STATUSES).nullable(),
    counts: z.object({
      /** Listings per status (statuses with none are left out). */
      listings: z.partialRecord(listingStatusSchema, z.number().int().nonnegative()),
      ordersAsBuyer: z.number().int().nonnegative(),
      ordersAsSeller: z.number().int().nonnegative(),
      openOrders: z.number().int().nonnegative(),
      reportsAgainstOpen: z.number().int().nonnegative(),
      reportsAgainstUpheld: z.number().int().nonnegative(),
      /** Users who blocked this user. */
      blockedBy: z.number().int().nonnegative(),
      /** Users this user blocked. */
      blocking: z.number().int().nonnegative(),
    }),
    /** The newest audit entries about this user (as actor or subject). */
    recentAudit: z.array(auditLogEntrySchema),
  })
  .meta({ id: 'AdminUserDetail' });
export type AdminUserDetail = z.output<typeof adminUserDetailSchema>;

/** POST /v1/admin/users/{id}/ban (admin only). */
export const banUserSchema = z
  .strictObject({ reason: noteText }, { error: ValidationMessage.Invalid })
  .meta({ id: 'BanUserRequest' });
export type BanUserRequest = z.output<typeof banUserSchema>;

/** POST /v1/admin/users/{id}/unban (admin only). */
export const unbanUserSchema = z
  .strictObject({ reason: noteText }, { error: ValidationMessage.Invalid })
  .meta({ id: 'UnbanUserRequest' });
export type UnbanUserRequest = z.output<typeof unbanUserSchema>;

// ── Reports ─────────────────────────────────────────────────────────────────

/** GET /v1/admin/reports query: newest first. */
export const adminReportsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(REPORT_STATUSES, { error: ValidationMessage.EnumInvalid }).optional(),
  targetType: z.enum(REPORT_TARGET_TYPES, { error: ValidationMessage.EnumInvalid }).optional(),
});
export type AdminReportsQuery = z.output<typeof adminReportsQuerySchema>;

const userRefSchema = z.object({ id: z.uuid(), displayName: z.string().nullable() });

/** A report in the admin reports list. */
export const adminReportSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(REPORT_STATUSES),
    reason: z.enum(REPORT_REASONS),
    description: z.string().nullable(),
    targetType: z.enum(REPORT_TARGET_TYPES),
    reporter: userRefSchema,
    /** The reported user (listing reports: the seller). */
    reportedUser: userRefSchema,
    /** Listing reports only. */
    listing: z
      .object({ id: z.uuid(), title: z.string().nullable(), status: listingStatusSchema })
      .nullable(),
    caseId: z.uuid().nullable(),
    createdAt: timestampSchema,
    resolvedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'AdminReport' });
export type AdminReport = z.output<typeof adminReportSchema>;

export const adminReportsPageSchema = cursorPageSchema(adminReportSchema).meta({
  id: 'AdminReportsPage',
});
export type AdminReportsPage = z.output<typeof adminReportsPageSchema>;

// ── Support tickets ─────────────────────────────────────────────────────────

/** GET /v1/admin/support-tickets/{id}: the ticket with its order, members and payment trail. */
export const adminSupportTicketDetailSchema = supportTicketSchema
  .extend({
    order: z
      .object({
        id: z.uuid(),
        status: z.enum(ORDER_STATUSES),
        method: z.enum(DEAL_METHODS),
        pricePaise: z.number().int().nonnegative(),
        buyerFeePaise: z.number().int().nonnegative(),
        totalPaise: z.number().int().nonnegative(),
        refundStatus: z.enum(REFUND_STATUSES).nullable(),
        createdAt: timestampSchema,
        paidAt: timestampSchema.nullable(),
        handedOverAt: timestampSchema.nullable(),
        completedAt: timestampSchema.nullable(),
        cancelledAt: timestampSchema.nullable(),
        refundedAt: timestampSchema.nullable(),
        listing: z.object({ id: z.uuid(), title: z.string().nullable() }),
      })
      .nullable(),
    buyer: userRefSchema.nullable(),
    seller: userRefSchema.nullable(),
    /** Messages in the order's chat. */
    messagesCount: z.number().int().nonnegative(),
    /** The order's payment events, oldest first (sanitised: no instrument or contact data). */
    paymentEvents: z.array(
      z.object({
        id: z.uuid(),
        kind: z.enum(PAYMENT_EVENT_KINDS),
        status: z.string().nullable(),
        amountPaise: z.number().int().nullable(),
        errorCode: z.string().nullable(),
        createdAt: timestampSchema,
      }),
    ),
    /** The outcomes that fit this ticket now (empty when resolved). */
    allowedOutcomes: z.array(z.enum(TICKET_OUTCOMES)),
  })
  .meta({ id: 'AdminSupportTicketDetail' });
export type AdminSupportTicketDetail = z.output<typeof adminSupportTicketDetailSchema>;

// ── Payouts (admin only, read-only) ─────────────────────────────────────────

export const adminPayoutAccountsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PAYOUT_ACCOUNT_STATUSES, { error: ValidationMessage.EnumInvalid }).optional(),
});
export type AdminPayoutAccountsQuery = z.output<typeof adminPayoutAccountsQuerySchema>;

/** A seller payout account (masked: only the last 4 characters of the PAN and bank account). */
export const adminPayoutAccountSchema = z
  .object({
    userId: z.uuid(),
    displayName: z.string().nullable(),
    status: z.enum(PAYOUT_ACCOUNT_STATUSES),
    legalName: z.string(),
    panLast4: z.string(),
    bankAccountLast4: z.string(),
    ifsc: z.string(),
    securePayEnabled: z.boolean(),
    razorpayAccountId: z.string().nullable(),
    /** Fields Razorpay asks to clarify (names only). */
    requirements: z.array(z.object({ field: z.string(), reason: z.string().nullable() })),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'AdminPayoutAccount' });
export type AdminPayoutAccount = z.output<typeof adminPayoutAccountSchema>;

export const adminPayoutAccountsPageSchema = cursorPageSchema(adminPayoutAccountSchema).meta({
  id: 'AdminPayoutAccountsPage',
});
export type AdminPayoutAccountsPage = z.output<typeof adminPayoutAccountsPageSchema>;

/** A Secure Pay order whose money is held in escrow (paid or disputed, not released). */
export const adminEscrowOrderSchema = z
  .object({
    orderId: z.uuid(),
    status: z.enum(['paid', 'disputed']),
    listing: z.object({ id: z.uuid(), title: z.string().nullable() }),
    buyerId: z.uuid(),
    sellerId: z.uuid(),
    pricePaise: z.number().int().nonnegative(),
    totalPaise: z.number().int().nonnegative(),
    paidAt: timestampSchema,
    handedOverAt: timestampSchema.nullable(),
    handoverDeadlineAt: timestampSchema.nullable(),
    /** When the money is released automatically (null: not handed over yet, or disputed). */
    releaseAt: timestampSchema.nullable(),
  })
  .meta({ id: 'AdminEscrowOrder' });
export type AdminEscrowOrder = z.output<typeof adminEscrowOrderSchema>;

export const adminEscrowPageSchema = cursorPageSchema(adminEscrowOrderSchema).meta({
  id: 'AdminEscrowPage',
});
export type AdminEscrowPage = z.output<typeof adminEscrowPageSchema>;

/** A failed release or refund (`payment_events` of kind transfer_failed / refund_failed). */
export const adminPaymentFailureSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['transfer_failed', 'refund_failed']),
    orderId: z.uuid().nullable(),
    userId: z.uuid().nullable(),
    amountPaise: z.number().int().nullable(),
    status: z.string().nullable(),
    errorCode: z.string().nullable(),
    createdAt: timestampSchema,
  })
  .meta({ id: 'AdminPaymentFailure' });
export type AdminPaymentFailure = z.output<typeof adminPaymentFailureSchema>;

export const adminPaymentFailuresPageSchema = cursorPageSchema(adminPaymentFailureSchema).meta({
  id: 'AdminPaymentFailuresPage',
});
export type AdminPaymentFailuresPage = z.output<typeof adminPaymentFailuresPageSchema>;

// ── Category editor (admin only) ────────────────────────────────────────────

/** A category as the editor sees it: closed ones and deprecated options included. */
export const adminCategorySchema = z
  .object({
    id: z.uuid(),
    slug: categorySlugSchema,
    parentId: z.uuid().nullable(),
    name: localizedTextSchema,
    icon: z.string().nullable(),
    sortOrder: z.number().int(),
    isActive: z.boolean(),
    /** The category's OWN fields (a sub-category also inherits its parent's). */
    attributeSchema: z.array(attributeDefinitionSchema),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'AdminCategory' });
export type AdminCategory = z.output<typeof adminCategorySchema>;

export const adminCategoryNodeSchema = adminCategorySchema
  .extend({ children: z.array(adminCategorySchema) })
  .meta({ id: 'AdminCategoryNode' });
export type AdminCategoryNode = z.output<typeof adminCategoryNodeSchema>;

/** GET /v1/admin/categories: the whole tree in order. */
export const adminCategoryTreeSchema = z
  .object({ items: z.array(adminCategoryNodeSchema) })
  .meta({ id: 'AdminCategoryTree' });
export type AdminCategoryTree = z.output<typeof adminCategoryTreeSchema>;

const iconSchema = z.string({ error: ValidationMessage.Invalid }).trim().min(1).max(64);
const sortOrderSchema = z.number({ error: ValidationMessage.Invalid }).int().min(0).max(100_000);

/** POST /v1/admin/categories: a new category (no parent) or sub-category (a top-level parent). */
export const createCategorySchema = z
  .strictObject(
    {
      slug: categorySlugSchema,
      parentId: z.uuid({ error: ValidationMessage.Invalid }).nullable().default(null),
      name: localizedTextSchema,
      icon: iconSchema.nullable().default(null),
      sortOrder: sortOrderSchema.optional(),
      isActive: z.boolean({ error: ValidationMessage.Invalid }).default(true),
      attributeSchema: attributeSchemaSchema.default([]),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'CreateCategoryRequest' });
export type CreateCategoryRequest = z.output<typeof createCategorySchema>;

/**
 * PUT /v1/admin/categories/{id}: labels, icon, order, open/closed and the attribute schema. The
 * slug and parent cannot be sent (locked); a changed schema must pass `checkCategoryChange`.
 */
export const updateCategorySchema = z
  .strictObject(
    {
      name: localizedTextSchema.optional(),
      icon: iconSchema.nullable().optional(),
      sortOrder: sortOrderSchema.optional(),
      isActive: z.boolean({ error: ValidationMessage.Invalid }).optional(),
      attributeSchema: attributeSchemaSchema.optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => Object.keys(value).length > 0, {
    error: ValidationMessage.Invalid,
  })
  .meta({ id: 'UpdateCategoryRequest' });
export type UpdateCategoryRequest = z.output<typeof updateCategorySchema>;

// ── Settings (admin only) ───────────────────────────────────────────────────

const int = (min: number, max: number) =>
  z.number({ error: ValidationMessage.Invalid }).int().min(min).max(max);

/**
 * Every editable marketplace number (`marketplace_settings`; ranges = the database CHECKs):
 * bargaining (brief §8.4), Secure Pay fee and timers (§8.3, Step 17), reviews (Step 18), and the
 * listing and alert timings that were environment variables before Step 20.
 */
const marketplaceSettingsShape = {
  minOfferPercent: int(1, 100),
  maxBuyerProposals: int(1, 10),
  offerExpiryHours: int(1, 720),
  reservationHours: int(1, 720),
  negotiationCooldownHours: int(0, 720),
  maxNegotiationsPerWindow: int(1, 100),
  negotiationWindowDays: int(1, 365),
  escrowAutoReleaseHours: int(1, 720),
  /** Basis points: 200 = 2%. */
  buyerProtectionFeeBps: int(0, 10_000),
  handoverDays: int(1, 60),
  meetupConfirmHours: int(1, 720),
  meetupDays: int(1, 60),
  reviewWindowDays: int(1, 60),
  listingActiveDays: int(1, 365),
  listingRenewWindowDays: int(1, 30),
  savedSearchAlertWindowMinutes: int(1, 1440),
  priceDropAlertMinIntervalHours: int(0, 720),
};

const renewWindowFits = (value: {
  readonly listingRenewWindowDays: number;
  readonly listingActiveDays: number;
}) => value.listingRenewWindowDays <= value.listingActiveDays;

/** PUT /v1/admin/settings/marketplace: every value (the whole form). */
export const updateMarketplaceSettingsSchema = z
  .strictObject(marketplaceSettingsShape, { error: ValidationMessage.Invalid })
  .refine(renewWindowFits, { path: ['listingRenewWindowDays'], error: ValidationMessage.Invalid })
  .meta({ id: 'UpdateMarketplaceSettingsRequest' });
export type AdminMarketplaceSettings = z.output<typeof updateMarketplaceSettingsSchema>;
export type UpdateMarketplaceSettingsRequest = AdminMarketplaceSettings;

/** The marketplace settings as the admin panel reads them. */
export const adminMarketplaceSettingsSchema = z
  .object({ ...marketplaceSettingsShape, updatedAt: timestampSchema })
  .meta({ id: 'AdminMarketplaceSettings' });

/** The defaults (also the migration defaults). */
export const DEFAULT_MARKETPLACE_SETTINGS: AdminMarketplaceSettings = Object.freeze({
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
  escrowAutoReleaseHours: 48,
  buyerProtectionFeeBps: 200,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
  reviewWindowDays: 14,
  listingActiveDays: 30,
  listingRenewWindowDays: 3,
  savedSearchAlertWindowMinutes: 60,
  priceDropAlertMinIntervalHours: 24,
});

/** PUT /v1/admin/settings/moderation: every value (the whole form). */
export const updateModerationSettingsSchema = z
  .strictObject(moderationSettingsShape, { error: ValidationMessage.Invalid })
  .refine(isModerationSettingsConsistent, {
    path: ['nsfwReviewConfidence'],
    error: ValidationMessage.Invalid,
  })
  .meta({ id: 'UpdateModerationSettingsRequest' });
export type UpdateModerationSettingsRequest = z.output<typeof updateModerationSettingsSchema>;

/** The moderation settings as the admin panel reads them. */
export const adminModerationSettingsSchema = z
  .object({ ...moderationSettingsShape, updatedAt: timestampSchema })
  .meta({ id: 'AdminModerationSettings' });

/** GET /v1/admin/settings. */
export const adminSettingsSchema = z
  .object({
    marketplace: adminMarketplaceSettingsSchema,
    moderation: adminModerationSettingsSchema,
  })
  .meta({ id: 'AdminSettings' });
export type AdminSettings = z.output<typeof adminSettingsSchema>;

/**
 * GET /v1/settings/client (public): the settings the apps show or compute with, so they never
 * hardcode them (bargaining values, Secure Pay fee and timers, review window, listing timings).
 */
export const clientSettingsSchema = marketplaceSettingsSchema
  .extend({
    escrowAutoReleaseHours: z.number().int().min(1),
    buyerProtectionFeeBps: z.number().int().min(0).max(10_000),
    handoverDays: z.number().int().min(1),
    meetupConfirmHours: z.number().int().min(1),
    meetupDays: z.number().int().min(1),
    reviewWindowDays: z.number().int().min(1),
    listingActiveDays: z.number().int().min(1),
    listingRenewWindowDays: z.number().int().min(1),
  })
  .meta({ id: 'ClientSettings' });
export type ClientSettings = z.output<typeof clientSettingsSchema>;

// ── Banned terms (admin only) ───────────────────────────────────────────────

export const adminBannedTermsQuerySchema = paginationQuerySchema.extend({
  q: z.string({ error: ValidationMessage.Invalid }).trim().min(1).max(100).optional(),
});
export type AdminBannedTermsQuery = z.output<typeof adminBannedTermsQuerySchema>;

export const adminBannedTermSchema = z
  .object({
    id: z.uuid(),
    term: z.string(),
    normalized: z.string(),
    severity: z.enum(BANNED_TERM_SEVERITIES),
    category: z.enum(BANNED_TERM_CATEGORIES),
    active: z.boolean(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'AdminBannedTerm' });
export type AdminBannedTerm = z.output<typeof adminBannedTermSchema>;

export const adminBannedTermsPageSchema = cursorPageSchema(adminBannedTermSchema).meta({
  id: 'AdminBannedTermsPage',
});
export type AdminBannedTermsPage = z.output<typeof adminBannedTermsPageSchema>;

/** POST /v1/admin/banned-terms (the server normalizes the term with `normalizeForModeration`). */
export const createBannedTermSchema = z
  .strictObject(
    {
      term: z
        .string({ error: ValidationMessage.Invalid })
        .trim()
        .min(1, { error: ValidationMessage.Invalid })
        .max(MAX_BANNED_TERM_LENGTH, { error: ValidationMessage.Invalid }),
      severity: z.enum(BANNED_TERM_SEVERITIES, { error: ValidationMessage.EnumInvalid }),
      category: z.enum(BANNED_TERM_CATEGORIES, { error: ValidationMessage.EnumInvalid }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'CreateBannedTermRequest' });
export type CreateBannedTermRequest = z.output<typeof createBannedTermSchema>;

/** PUT /v1/admin/banned-terms/{id}: at least one of severity, category, active. */
export const updateBannedTermSchema = z
  .strictObject(
    {
      severity: z.enum(BANNED_TERM_SEVERITIES, { error: ValidationMessage.EnumInvalid }).optional(),
      category: z.enum(BANNED_TERM_CATEGORIES, { error: ValidationMessage.EnumInvalid }).optional(),
      active: z.boolean({ error: ValidationMessage.Invalid }).optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => Object.keys(value).length > 0, {
    error: ValidationMessage.Invalid,
  })
  .meta({ id: 'UpdateBannedTermRequest' });
export type UpdateBannedTermRequest = z.output<typeof updateBannedTermSchema>;

// ── Audit log (admin only) ──────────────────────────────────────────────────

/** GET /v1/admin/audit-logs query: newest first (keyset on created_at, id). */
export const adminAuditLogsQuerySchema = paginationQuerySchema.extend({
  actorUserId: z.uuid({ error: ValidationMessage.Invalid }).optional(),
  action: z
    .string({ error: ValidationMessage.Invalid })
    .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/, { error: ValidationMessage.Invalid })
    .max(100)
    .optional(),
  entityType: z.string({ error: ValidationMessage.Invalid }).trim().min(1).max(64).optional(),
  entityId: z.string({ error: ValidationMessage.Invalid }).trim().min(1).max(128).optional(),
});
export type AdminAuditLogsQuery = z.output<typeof adminAuditLogsQuerySchema>;

export const adminAuditLogsPageSchema = cursorPageSchema(auditLogEntrySchema).meta({
  id: 'AuditLogsPage',
});
export type AdminAuditLogsPage = z.output<typeof adminAuditLogsPageSchema>;

// ── Stats dashboard ─────────────────────────────────────────────────────────

export const ADMIN_STATS_RANGES = ['7d', '30d', '90d'] as const;
export type AdminStatsRange = (typeof ADMIN_STATS_RANGES)[number];
/** Days covered by each range. */
export const ADMIN_STATS_RANGE_DAYS: Readonly<Record<AdminStatsRange, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

/** GET /v1/admin/stats query. */
export const adminStatsQuerySchema = z.object({
  range: z.enum(ADMIN_STATS_RANGES, { error: ValidationMessage.EnumInvalid }).default('30d'),
});
export type AdminStatsQuery = z.output<typeof adminStatsQuerySchema>;

const count = z.number().int().nonnegative();

/** One day of the dashboard series (UTC date `YYYY-MM-DD`). */
export const adminStatsDaySchema = z
  .object({
    date: z.iso.date(),
    newUsers: count,
    listingsPublished: count,
    ordersCreated: count,
    ordersCompleted: count,
    /** Value of the orders completed that day (paise, item prices). */
    gmvPaise: count,
    negotiationsStarted: count,
    negotiationsAccepted: count,
  })
  .meta({ id: 'AdminStatsDay' });
export type AdminStatsDay = z.output<typeof adminStatsDaySchema>;

/** GET /v1/admin/stats: totals for the range (and current counts) plus the daily series. */
export const adminStatsSchema = z
  .object({
    range: z.enum(ADMIN_STATS_RANGES),
    from: timestampSchema,
    to: timestampSchema,
    generatedAt: timestampSchema,
    users: z.object({ total: count, new: count }),
    listings: z.object({ published: count, active: count, pendingReview: count }),
    orders: z.object({
      created: count,
      completed: count,
      gmvPaise: count,
      /** Share of the created orders that use Secure Pay, in basis points (0–10000). */
      securePayShareBps: z.number().int().min(0).max(10_000),
    }),
    negotiations: z.object({ started: count, accepted: count }),
    moderation: z.object({
      openCases: count,
      openReports: count,
      openTickets: count,
      /** Median hours from opening to resolution of the cases resolved in the range. */
      medianHoursToResolve: z.number().nonnegative().nullable(),
    }),
    daily: z.array(adminStatsDaySchema),
  })
  .meta({ id: 'AdminStats' });
export type AdminStats = z.output<typeof adminStatsSchema>;
