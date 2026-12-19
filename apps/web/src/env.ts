import { z } from 'zod';

const envSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url().default('http://localhost:3000'),
});

/**
 * Validated public environment. NEXT_PUBLIC_* values are inlined at build time, so each one
 * must be referenced literally (process.env.NEXT_PUBLIC_...) for Next.js to replace it.
 */
export const env = envSchema.parse({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
});
