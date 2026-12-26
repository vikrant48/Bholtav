import type { AuthSession } from '@bholtav/api-client';

/**
 * Where the user is in the sign-in journey:
 * loading → signed-out | needs-profile (first sign-in, no profile yet) | signed-in.
 * `offline`: the session could not be checked because the API was unreachable.
 */
export type AuthStatus = 'loading' | 'offline' | 'signed-out' | 'needs-profile' | 'signed-in';

export function statusFromSession(session: AuthSession | null): AuthStatus {
  if (session === null) return 'signed-out';
  return session.user.profileComplete ? 'signed-in' : 'needs-profile';
}

/**
 * Who may see a page:
 * - public: everyone (signed-in users who still need a profile are sent to set it up);
 * - auth: sign-in pages, signed-out users only;
 * - setup: profile setup, users without a profile only;
 * - protected: signed-in users with a profile only;
 * - open: everyone, whatever their state, never redirected: the checkout page (which the mobile app
 *   opens with a checkout token and no website session) and the password pages ("Forgot password?"
 *   is opened from sign-in and from Settings; a reset ends the session and its page must stay to
 *   say so).
 */
export type RouteArea = 'public' | 'auth' | 'setup' | 'protected' | 'open';

export const LOGIN_PATH = '/login';
export const EMAIL_SIGN_IN_PATH = '/login/email';
export const PROFILE_SETUP_PATH = '/profile/setup';
export const FORGOT_PASSWORD_PATH = '/forgot-password';
/** The emailed link: `/reset-password#token=…` (the token is in the fragment, never sent to a server). */
export const RESET_PASSWORD_PATH = '/reset-password';
const PROTECTED_PREFIXES = [
  '/sell',
  '/my-listings',
  '/chats',
  '/profile',
  '/favorites',
  '/saved-searches',
  '/alerts',
  '/recently-viewed',
  '/settings',
  '/orders',
];
const OPEN_PREFIXES = ['/pay', FORGOT_PASSWORD_PATH, RESET_PASSWORD_PATH];

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** "Forgot password?", with the address the user typed (if any) filled in. */
export function forgotPasswordPath(email: string | null): string {
  const typed = email?.trim() ?? '';
  return typed === ''
    ? FORGOT_PASSWORD_PATH
    : `${FORGOT_PASSWORD_PATH}?${new URLSearchParams({ email: typed }).toString()}`;
}

export function areaForPath(pathname: string): RouteArea {
  if (OPEN_PREFIXES.some((prefix) => hasPrefix(pathname, prefix))) return 'open';
  if (hasPrefix(pathname, LOGIN_PATH)) return 'auth';
  if (hasPrefix(pathname, PROFILE_SETUP_PATH)) return 'setup';
  if (PROTECTED_PREFIXES.some((prefix) => hasPrefix(pathname, prefix))) return 'protected';
  return 'public';
}

// Control characters and backslashes (browsers treat `\` like `/`, so `/\evil.com` is external).
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f\\]/;
const BASE = 'https://bholtav.invalid';

/**
 * Accepts a post-sign-in destination only if it is a path on this site: it must start with a single
 * `/` (not `//`, which is another host) and may not contain backslashes or control characters.
 * Sign-in pages are refused so the user cannot be sent back into a loop. Returns null otherwise.
 */
export function safeNextPath(value: string | readonly string[] | null | undefined): string | null {
  const raw = typeof value === 'object' && value !== null ? value[0] : value;
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || UNSAFE_PATH_CHARS.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (hasPrefix(url.pathname, LOGIN_PATH)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** `path?next=<next>` (or `path` when there is nowhere to return to). */
export function withNext(path: string, next: string | null): string {
  return next === null ? path : `${path}?${new URLSearchParams({ next }).toString()}`;
}

export interface RouteInput {
  status: AuthStatus;
  pathname: string;
  /** Current path with its query, used as the return address after sign-in. */
  currentPath: string;
  /** The page's own `?next=` (already checked with safeNextPath). */
  next: string | null;
  /**
   * True when a session just ended on this page (signed out, account deleted, or the refresh
   * token was refused): the user is taken to sign-in even from a public page.
   */
  sessionEnded?: boolean;
}

/** Where to send the user instead of this page, or null to stay. */
export function redirectFor({
  status,
  pathname,
  currentPath,
  next,
  sessionEnded = false,
}: RouteInput): string | null {
  const area = areaForPath(pathname);
  if (area === 'open') return null;
  switch (status) {
    case 'loading':
    case 'offline':
      return null;
    case 'signed-out':
      if (area === 'protected' || (area === 'public' && sessionEnded)) {
        return withNext(LOGIN_PATH, safeNextPath(currentPath));
      }
      if (area === 'setup') return withNext(LOGIN_PATH, next);
      return null;
    case 'needs-profile':
      if (area === 'setup') return null;
      return withNext(PROFILE_SETUP_PATH, area === 'auth' ? next : safeNextPath(currentPath));
    case 'signed-in':
      if (area === 'auth' || area === 'setup') return next ?? '/';
      return null;
  }
}

/** Whether the page's content may be shown now (otherwise a loading state is shown). */
export function canRender(status: AuthStatus, pathname: string): boolean {
  switch (areaForPath(pathname)) {
    case 'open':
      return true;
    case 'public':
      return status !== 'needs-profile';
    case 'auth':
      return status === 'signed-out';
    case 'setup':
      return status === 'needs-profile';
    case 'protected':
      return status === 'signed-in';
  }
}
