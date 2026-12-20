import type { NextConfig } from 'next';
import { readServerEnv } from './src/env.server.ts';

const { API_URL } = readServerEnv();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  /**
   * The browser calls the API on this site's own origin (`/v1/...`), so the httpOnly refresh-token
   * cookie the API sets (Path=/v1/auth, SameSite=Strict) is first-party. Rewrites are resolved
   * when the app is built: set API_URL at build time for production.
   */
  rewrites() {
    return Promise.resolve([{ source: '/v1/:path*', destination: `${API_URL}/v1/:path*` }]);
  },
};

export default nextConfig;
