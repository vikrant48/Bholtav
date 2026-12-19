import type { MetadataRoute } from 'next';

/** Block all crawlers from the admin panel. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
