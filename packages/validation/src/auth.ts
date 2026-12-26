import { z } from 'zod';
import { emailSchema } from './email.js';
import { devicePlatformSchema, userRoleSchema } from './enums.js';
import { ValidationMessage, typeError } from './messages.js';
import { e164IndianMobileSchema, indianMobileSchema } from './phone.js';

/** Password length limits (OWASP ASVS L2: at least 12 characters; long passphrases allowed). */
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
/** Digits in a phone sign-in code. */
export const OTP_LENGTH = 6;

/**
 * A new password. Never trimmed or changed (spaces are allowed); length is counted in Unicode
 * code points, so Hindi and emoji count as one character each.
 */
export const passwordSchema = z
  .string({
    error: typeError(ValidationMessage.PasswordRequired, ValidationMessage.PasswordRequired),
  })
  .min(1, { error: ValidationMessage.PasswordRequired, abort: true })
  .refine((value) => Array.from(value).length >= MIN_PASSWORD_LENGTH, {
    error: ValidationMessage.PasswordTooShort,
    abort: true,
  })
  .refine((value) => Array.from(value).length <= MAX_PASSWORD_LENGTH, {
    error: ValidationMessage.PasswordTooLong,
  });

/**
 * The password typed at sign-in: only bounded, never checked against the current policy (an
 * account may predate it). The server answers wrong credentials with one generic error.
 */
export const loginPasswordSchema = z
  .string({
    error: typeError(ValidationMessage.PasswordRequired, ValidationMessage.PasswordRequired),
  })
  .min(1, { error: ValidationMessage.PasswordRequired })
  .max(MAX_PASSWORD_LENGTH * 4, { error: ValidationMessage.PasswordTooLong });

/** The code from the SMS: exactly OTP_LENGTH ASCII digits (surrounding spaces are removed). */
export const otpCodeSchema = z
  .string({ error: ValidationMessage.OtpCodeInvalid })
  .trim()
  .regex(new RegExp(`^[0-9]{${String(OTP_LENGTH)}}$`), { error: ValidationMessage.OtpCodeInvalid });

/** Opaque token from a provider or the API (bounded so a request cannot carry megabytes). */
const tokenSchema = (maxLength: number) =>
  z
    .string({ error: ValidationMessage.TokenInvalid })
    .min(16, { error: ValidationMessage.TokenInvalid })
    .max(maxLength, { error: ValidationMessage.TokenInvalid });

/**
 * The app installation (or browser) signing in. `installationId` is a random ID the client creates
 * once and keeps (expo-secure-store on mobile, localStorage on the web).
 */
export const deviceInfoSchema = z
  .strictObject({
    installationId: z
      .string({ error: ValidationMessage.InstallationIdInvalid })
      .regex(/^[A-Za-z0-9_-]{8,128}$/, { error: ValidationMessage.InstallationIdInvalid }),
    platform: devicePlatformSchema,
    /** Device model or browser name, shown in "your devices". */
    name: z.string().trim().min(1).max(100).optional(),
    appVersion: z.string().trim().min(1).max(32).optional(),
  })
  .meta({ id: 'DeviceInfo' });

export const otpRequestSchema = z
  .strictObject({ phone: indianMobileSchema })
  .meta({ id: 'OtpRequest' });

export const otpVerifySchema = z
  .strictObject({ phone: indianMobileSchema, code: otpCodeSchema, device: deviceInfoSchema })
  .meta({ id: 'OtpVerifyRequest' });

export const emailRegisterSchema = z
  .strictObject({ email: emailSchema, password: passwordSchema, device: deviceInfoSchema })
  .meta({ id: 'EmailRegisterRequest' });

export const emailLoginSchema = z
  .strictObject({ email: emailSchema, password: loginPasswordSchema, device: deviceInfoSchema })
  .meta({ id: 'EmailLoginRequest' });

export const googleSignInSchema = z
  .strictObject({
    /** The Google ID token (JWT) from Google Sign-In on the client. */
    idToken: tokenSchema(4096),
    device: deviceInfoSchema,
  })
  .meta({ id: 'GoogleSignInRequest' });

export const appleSignInSchema = z
  .strictObject({
    /** The identity token (JWT) from Sign in with Apple. */
    identityToken: tokenSchema(4096),
    /**
     * The raw nonce the client generated; its SHA-256 (hex) was passed to Apple and must be the
     * token's `nonce` claim (replay protection).
     */
    nonce: z
      .string({ error: ValidationMessage.TokenInvalid })
      .min(16, { error: ValidationMessage.TokenInvalid })
      .max(128, { error: ValidationMessage.TokenInvalid }),
    device: deviceInfoSchema,
  })
  .meta({ id: 'AppleSignInRequest' });

/**
 * Refresh request. Mobile apps send the refresh token in the body; the web app sends nothing here
 * (its refresh token travels in an httpOnly cookie).
 */
export const refreshRequestSchema = z
  .strictObject({ refreshToken: tokenSchema(256).optional() })
  .meta({ id: 'RefreshRequest' });

/** A password reset link stops working this many minutes after it was sent. */
export const PASSWORD_RESET_LINK_MINUTES = 30;

/** The token in a password reset link: 32 random bytes, base64url (43 characters). */
export const passwordResetTokenSchema = z
  .string({ error: ValidationMessage.TokenInvalid })
  .regex(/^[A-Za-z0-9_-]{43}$/, { error: ValidationMessage.TokenInvalid });

/** "Forgot password?": the email address of the account. */
export const passwordForgotSchema = z
  .strictObject({ email: emailSchema })
  .meta({ id: 'PasswordForgotRequest' });

/** A new password chosen through the emailed reset link. */
export const passwordResetSchema = z
  .strictObject({ token: passwordResetTokenSchema, password: passwordSchema })
  .meta({ id: 'PasswordResetRequest' });

/** Change password while signed in. The current password is only bounded, like at sign-in. */
export const passwordChangeSchema = z
  .strictObject({ currentPassword: loginPasswordSchema, newPassword: passwordSchema })
  .meta({ id: 'PasswordChangeRequest' });

/**
 * Answer to "Forgot password?". The same answer whether or not an account uses the address, so it
 * never tells who has an account.
 */
export const passwordResetRequestedSchema = z
  .object({
    /** The emailed link stops working after this many minutes. */
    expiresInMinutes: z.number().int().positive(),
  })
  .meta({ id: 'PasswordResetRequested' });

/** Answer to an OTP request. The same answer whether or not an account exists for the number. */
export const otpChallengeSchema = z
  .object({
    /** The code stops working after this many seconds. */
    expiresInSeconds: z.number().int().positive(),
    /** A new code can be requested after this many seconds. */
    resendAfterSeconds: z.number().int().nonnegative(),
  })
  .meta({ id: 'OtpChallenge' });

/** The signed-in user's own account. Only ever sent to that user. */
export const authUserSchema = z
  .object({
    id: z.uuid(),
    role: userRoleSchema,
    phone: e164IndianMobileSchema.nullable(),
    email: z.email().nullable(),
    emailVerified: z.boolean(),
    hasPassword: z.boolean(),
    /** False until the profile (name, …) is set up after the first sign-in. */
    profileComplete: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'AuthUser' });

/** Tokens and account after a sign-in or refresh. */
export const authSessionSchema = z
  .object({
    user: authUserSchema,
    /** JWT for `Authorization: Bearer …`, valid for 15 minutes. */
    accessToken: z.string(),
    accessTokenExpiresAt: z.iso.datetime({ offset: true }),
    /**
     * Rotating refresh token: use it once, then keep the new one. Absent for web clients, which
     * get it as an httpOnly cookie instead.
     */
    refreshToken: z.string().optional(),
    refreshTokenExpiresAt: z.iso.datetime({ offset: true }),
    /** True when this sign-in created the account. */
    isNewUser: z.boolean(),
  })
  .meta({ id: 'AuthSession' });

/** Error codes (`message` of 401/403/409/429/503 responses) for clients to translate. */
export const AuthErrorCode = {
  Unauthenticated: 'auth.unauthenticated',
  Forbidden: 'auth.forbidden',
  InvalidCredentials: 'auth.invalid_credentials',
  EmailTaken: 'auth.email_taken',
  OtpInvalid: 'auth.otp_invalid',
  OtpExpired: 'auth.otp_expired',
  OtpAttemptsExceeded: 'auth.otp_attempts_exceeded',
  RefreshInvalid: 'auth.refresh_invalid',
  RefreshReused: 'auth.refresh_reused',
  IdentityTokenInvalid: 'auth.identity_token_invalid',
  ProviderNotConfigured: 'auth.provider_not_configured',
  /** The account is suspended; `until` in the error body when the suspension has an end. */
  AccountSuspended: 'auth.account_suspended',
  /** The account was banned for good (Step 20). */
  AccountBanned: 'auth.account_banned',
  ReauthenticationRequired: 'auth.reauthentication_required',
  SmsUnavailable: 'auth.sms_unavailable',
  /** Emails cannot be sent (no email provider set up, or it failed): no password reset now. */
  EmailUnavailable: 'auth.email_unavailable',
  /** The password reset link expired, was used, or a newer link replaced it. */
  ResetLinkInvalid: 'auth.reset_link_invalid',
  /**
   * Change password: the current password typed is wrong. A 400, not a 401, so the apps do not
   * take it for an expired session.
   */
  WrongPassword: 'auth.wrong_password',
  /** Change password on an account that has no password (phone, Google or Apple sign-in only). */
  PasswordNotSet: 'auth.password_not_set',
  RateLimited: 'rate_limit.exceeded',
} as const;
export type AuthErrorCode = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

/** Body of non-validation errors (401, 403, 404, 409, 429, 503, …). */
export const apiErrorResponseSchema = z
  .object({
    statusCode: z.number().int(),
    error: z.string(),
    /** A stable code such as `auth.invalid_credentials`. */
    message: z.string(),
    /** For 429: seconds until the request may be retried (also in the `Retry-After` header). */
    retryAfterSeconds: z.number().int().nonnegative().optional(),
    /** For limits with a known end (new-account limits, Step 19): when to try again. */
    retryAt: z.iso.datetime({ offset: true }).optional(),
    /** For `auth.account_suspended` (Step 20): when the suspension ends (absent: until lifted). */
    until: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'ApiError' });

export type DeviceInfo = z.output<typeof deviceInfoSchema>;
export type OtpChallenge = z.output<typeof otpChallengeSchema>;
export type PasswordResetRequested = z.output<typeof passwordResetRequestedSchema>;
export type AuthUser = z.output<typeof authUserSchema>;
export type AuthSession = z.output<typeof authSessionSchema>;
export type ApiErrorResponse = z.output<typeof apiErrorResponseSchema>;
