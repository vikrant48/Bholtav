import { z } from 'zod';

/**
 * Server-only environment, read by next.config.ts (never imported by app code, so it cannot reach
 * a client bundle). Not NEXT_PUBLIC_: the browser only ever talks to this site's own origin.
 */
const serverEnvSchema = z.object({
  /**
   * Origin of the Bholtav API that `/v1/*` is proxied to, e.g. `http://localhost:4000`. No path:
   * every API path already starts with /v1.
   */
  API_URL: z
    .url({ protocol: /^https?$/ })
    .default('http://localhost:4000')
    .transform((value) => value.replace(/\/+$/, ''))
    .refine((value) => new URL(value).pathname === '/', {
      error: 'API_URL must be an origin without a path (e.g. http://localhost:4000)',
    }),
});

export type ServerEnv = z.output<typeof serverEnvSchema>;

export function readServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  return serverEnvSchema.parse({ API_URL: source.API_URL });
}
