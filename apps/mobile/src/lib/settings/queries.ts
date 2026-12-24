import { marketplaceSettingsClient } from '@bholtav/api-client';
import type { ClientSettings } from '@bholtav/validation';
import { useQuery } from '@tanstack/react-query';
import { useServices } from '@/lib/services';
import { unwrap } from '@/lib/sell/queries';

/** The admin can change these at any time; a few minutes of delay is fine. */
const CLIENT_SETTINGS_STALE_MS = 5 * 60_000;

export const clientSettingsKey = ['settings', 'client'] as const;

/**
 * GET /v1/settings/client (public, Step 20): the marketplace values the admin panel can change
 * (escrow release hours, review window, listing renew window, …), read instead of hardcoding them.
 */
export function useClientSettings() {
  const { manager } = useServices();
  return useQuery({
    queryKey: clientSettingsKey,
    queryFn: (): Promise<ClientSettings> =>
      unwrap(marketplaceSettingsClient({ client: manager.client })),
    staleTime: CLIENT_SETTINGS_STALE_MS,
  });
}
