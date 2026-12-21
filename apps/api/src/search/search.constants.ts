import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Home feed sections (Step 11). */
export const FEED = {
  /** "Near you": listings within this distance, closest first. */
  nearYouRadiusKm: 25,
  /** "New": the newest listings within this distance (all of India without a position). */
  newRadiusKm: 100,
  /** Extra listings per section, to make up for the caller's own ones being removed. */
  ownListingsMargin: 5,
} as const;

/**
 * Per-IP limits (brief §5). Generous: many Indian mobile users share one public IP (carrier
 * NAT), and typing in the search box sends a request every few keystrokes.
 */
export const SEARCH_LIMITS = {
  searchPerIp: { limit: 600, windowSeconds: 5 * 60 },
  feedPerIp: { limit: 300, windowSeconds: 5 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Sitemap reads (Step 12): called by the website's sitemap routes, cached by the CDN. */
export const SITEMAP_LIMITS = {
  perIp: { limit: 300, windowSeconds: 5 * 60 },
} as const satisfies Record<string, RateLimitRule>;
