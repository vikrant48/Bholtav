import { env } from '@/env';

/** This site's public origin without a trailing slash (`https://bhavbol.com`). */
export function siteOrigin(siteUrl: string = env.NEXT_PUBLIC_SITE_URL): string {
  return siteUrl.replace(/\/+$/, '');
}

/** Absolute URL of a path on this site (canonical links, sitemaps, sharing). */
export function absoluteUrl(path: string, siteUrl: string = env.NEXT_PUBLIC_SITE_URL): string {
  const origin = siteOrigin(siteUrl);
  if (path === '' || path === '/') return `${origin}/`;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}
