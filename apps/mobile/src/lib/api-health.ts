import { z } from 'zod';

const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
});

export type ApiHealth = z.infer<typeof healthSchema>;

/**
 * Calls GET /v1/health on the API. Used by the start screen to show whether the phone can
 * reach the backend. Replaced by the generated API client (packages/api-client) in Step 2.
 */
export async function fetchApiHealth(apiUrl: string, signal?: AbortSignal): Promise<ApiHealth> {
  const response = await fetch(`${apiUrl}/v1/health`, { signal: signal ?? null });
  if (!response.ok) {
    throw new Error(`API health check failed with HTTP ${String(response.status)}`);
  }
  return healthSchema.parse(await response.json());
}
