import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Phone sign-in codes. */
export const OTP_POLICY = {
  /** A code is valid for 5 minutes. */
  ttlSeconds: 5 * 60,
  /** A new code can be requested 60 seconds after the previous one. */
  resendAfterSeconds: 60,
  /** Wrong codes allowed before the code is void. */
  maxAttempts: 5,
} as const;

/**
 * Rate limits (brief §5). Per-IP limits are generous: many Indian mobile users share one public
 * IP address (carrier-grade NAT). Per-account limits are the tight ones.
 */
export const AUTH_LIMITS = {
  otpRequestPerPhone: { limit: 5, windowSeconds: 60 * 60 },
  otpRequestPerIp: { limit: 60, windowSeconds: 60 * 60 },
  otpVerifyPerIp: { limit: 120, windowSeconds: 15 * 60 },
  loginPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  loginPerIp: { limit: 100, windowSeconds: 15 * 60 },
  registerPerIp: { limit: 20, windowSeconds: 60 * 60 },
  identityProviderPerIp: { limit: 100, windowSeconds: 15 * 60 },
  refreshPerIp: { limit: 600, windowSeconds: 15 * 60 },
  passwordForgotPerIp: { limit: 20, windowSeconds: 60 * 60 },
  passwordForgotPerEmail: { limit: 5, windowSeconds: 60 * 60 },
  passwordResetPerIp: { limit: 30, windowSeconds: 15 * 60 },
  passwordChangePerUser: { limit: 10, windowSeconds: 15 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Deleting the account needs a sign-in (OTP, password, Google, Apple) at most this long ago. */
export const RECENT_AUTH_SECONDS = 10 * 60;

/** httpOnly cookie that carries the refresh token for web clients (brief §5). */
export const REFRESH_COOKIE = {
  name: 'bholtav_refresh',
  /** Sent only to the auth endpoints that use it. */
  path: '/v1/auth',
} as const;
