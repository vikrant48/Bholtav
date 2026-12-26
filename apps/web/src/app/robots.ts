import type { MetadataRoute } from 'next';
import { absoluteUrl } from '@/lib/seo/site-url';

/** Pages search engines may crawl: everything public except search results and account pages. */
const DISALLOWED_PATHS = [
  '/search',
  '/sell',
  '/my-listings',
  '/profile',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/chats',
  '/favorites',
  '/saved-searches',
  '/alerts',
  '/recently-viewed',
  '/settings',
  '/orders',
  '/pay',
  '/v1/',
] as const;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...DISALLOWED_PATHS] },
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
