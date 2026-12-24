import type { NextConfig } from 'next';
import { readServerEnv } from './src/env.server.ts';

const { API_URL } = readServerEnv();

/**
 * Headers for every response. The Content-Security-Policy (with a per-request nonce) is set in
 * src/proxy.ts, because a nonce needs a fresh value for each page view.
 */
const securityHeaders = [
  // The admin panel must never be framed (clickjacking) …
  { key: 'X-Frame-Options', value: 'DENY' },
  // … never leak its URLs (user and case IDs) to other sites …
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // … and never be indexed.
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  /**
   * The browser calls the API on this site's own origin (`/v1/...`), so the httpOnly admin
   * refresh-token cookie the API sets (`bholtav_admin_refresh`, Path=/v1/admin/auth,
   * SameSite=Strict) is first-party. Rewrites are resolved when the app is built: set API_URL at
   * build time for production.
   */
  rewrites() {
    return Promise.resolve([{ source: '/v1/:path*', destination: `${API_URL}/v1/:path*` }]);
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: securityHeaders }]);
  },
};

export default nextConfig;
