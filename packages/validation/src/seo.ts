import { z } from 'zod';
import { cursorSchema } from './pagination.js';

/*
 * Data for the website's split sitemaps (Step 12). Active listings are spread over a fixed number
 * of shards by the last byte of their ID (random in a UUIDv7), so each shard's sitemap stays far
 * below the 50,000-URL limit (10M listings / 256 ≈ 39,000) and keeps the same URL over time.
 */

export const SITEMAP_SHARD_COUNT = 256;
/** Listings per request when reading a shard (a shard's sitemap reads several pages). */
export const SITEMAP_PAGE_SIZE = 5_000;

/** The shard of a listing: the last byte of its ID (0–255). */
export function sitemapShardOf(listingId: string): number {
  return Number.parseInt(listingId.slice(-2), 16);
}

const timestampSchema = z.iso.datetime({ offset: true });

/** GET /v1/seo/sitemap/listings: the shards that have listings. */
export const sitemapShardsSchema = z
  .object({
    shards: z.array(
      z.object({
        shard: z
          .number()
          .int()
          .min(0)
          .max(SITEMAP_SHARD_COUNT - 1),
        count: z.number().int().nonnegative(),
        /** Latest change of a listing in the shard. */
        lastModified: timestampSchema.nullable(),
      }),
    ),
  })
  .meta({ id: 'SitemapShards' });
export type SitemapShards = z.output<typeof sitemapShardsSchema>;

/** The `{shard}` path parameter. */
export const sitemapShardParamSchema = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(0)
      .max(SITEMAP_SHARD_COUNT - 1),
  );

export const sitemapListingsQuerySchema = z.object({ cursor: cursorSchema.optional() });

/** GET /v1/seo/sitemap/listings/{shard}: one page of a shard, in ID order. */
export const sitemapListingsPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        updatedAt: timestampSchema,
        /** Large cover photo, for the image sitemap extension. */
        imageUrl: z.url().nullable(),
      }),
    ),
    nextCursor: cursorSchema.nullable(),
  })
  .meta({ id: 'SitemapListingsPage' });
export type SitemapListingsPage = z.output<typeof sitemapListingsPageSchema>;
