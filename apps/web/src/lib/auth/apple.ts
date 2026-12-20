import { loadScript } from '../load-script';

export const APPLE_SCRIPT_SRC =
  'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';

/** The parts of Sign in with Apple JS (`AppleID.auth`) this site uses. */
export interface AppleAuthInitOptions {
  clientId: string;
  scope: string;
  redirectURI: string;
  usePopup: boolean;
  /** SHA-256 (hex) of the raw nonce; Apple puts it in the identity token. */
  nonce: string;
  state?: string;
}

export interface AppleSignInResponse {
  authorization: { id_token: string; code: string; state?: string };
}

export interface AppleIdAuth {
  init(options: AppleAuthInitOptions): void;
  signIn(): Promise<AppleSignInResponse>;
}

declare global {
  interface Window {
    AppleID?: { auth?: AppleIdAuth };
  }
}

/** Loads Sign in with Apple JS; resolves with `AppleID.auth`, or null if unavailable. */
export async function loadAppleId(): Promise<AppleIdAuth | null> {
  try {
    await loadScript(APPLE_SCRIPT_SRC);
  } catch {
    return null;
  }
  return window.AppleID?.auth ?? null;
}

/** The nonce is hashed with crypto.subtle, which needs a secure context (https or localhost). */
export function canUseAppleSignIn(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A fresh random nonce: 32 random bytes as 64 hex characters (the API accepts 16–128). */
export function createRawNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** SHA-256 of the nonce as lowercase hex (what Apple expects in `nonce`). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

/** Errors Apple reports when the user simply closed or cancelled the popup. */
export function isAppleCancel(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('error' in error)) return false;
  const code = error.error;
  return code === 'popup_closed_by_user' || code === 'user_cancelled_authorize';
}
