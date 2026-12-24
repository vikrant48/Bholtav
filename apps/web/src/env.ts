import { z } from 'zod';

/** An optional value: unset and empty (`KEY=` in .env) both mean "not configured". */
function optional<T extends z.ZodType<string>>(schema: T) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional(),
  );
}

/** OpenStreetMap-based free style (OpenFreeMap) used when no map style is configured. */
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** apps/realtime's local port (PORT=4001 in its .env.example). */
export const DEFAULT_REALTIME_URL = 'http://localhost:4001';

const envSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url().default('http://localhost:3000'),
  /** Google Identity Services web client ID. Unset: the Google button is hidden. */
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: optional(z.string().trim().min(1)),
  /** Sign in with Apple Services ID. The Apple button needs this and the redirect URI. */
  NEXT_PUBLIC_APPLE_SERVICE_ID: optional(z.string().trim().min(1)),
  /** Return URL registered for the Services ID (with usePopup it is only checked by Apple). */
  NEXT_PUBLIC_APPLE_REDIRECT_URI: optional(z.url()),
  /** MapLibre style JSON for the sell wizard's location map. Unset: DEFAULT_MAP_STYLE_URL. */
  NEXT_PUBLIC_MAP_STYLE_URL: optional(z.url()).transform((value) => value ?? DEFAULT_MAP_STYLE_URL),
  /** Realtime service (Socket.IO) for live chat. Unset: the local service, DEFAULT_REALTIME_URL. */
  NEXT_PUBLIC_REALTIME_URL: optional(z.url()).transform((value) => value ?? DEFAULT_REALTIME_URL),
  /**
   * Phone OTP sign-in. `false` hides "Continue with phone" until SMS is set up on the API
   * (SMS_PROVIDER=none there). Default: shown.
   */
  NEXT_PUBLIC_PHONE_SIGN_IN: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

/**
 * Validated public environment. NEXT_PUBLIC_* values are inlined at build time, so each one
 * must be referenced literally (process.env.NEXT_PUBLIC_...) for Next.js to replace it.
 * Server-only values live in env.server.ts and must never be imported from here.
 */
export const env = envSchema.parse({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  NEXT_PUBLIC_APPLE_SERVICE_ID: process.env.NEXT_PUBLIC_APPLE_SERVICE_ID,
  NEXT_PUBLIC_APPLE_REDIRECT_URI: process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI,
  NEXT_PUBLIC_MAP_STYLE_URL: process.env.NEXT_PUBLIC_MAP_STYLE_URL,
  NEXT_PUBLIC_REALTIME_URL: process.env.NEXT_PUBLIC_REALTIME_URL,
  NEXT_PUBLIC_PHONE_SIGN_IN: process.env.NEXT_PUBLIC_PHONE_SIGN_IN,
});
