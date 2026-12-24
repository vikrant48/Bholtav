'use client';

import { marketplaceSettingsClient, type Client } from '@bholtav/api-client';
import type { ClientSettings } from '@bholtav/validation';
import { useEffect, useState } from 'react';

/*
 * GET /v1/settings/client (public, Step 20): the marketplace values the admin panel can change
 * (escrow release hours, review window, listing renew window, …). Clients read them here instead
 * of hardcoding numbers.
 */

/** Settings per API client (a new sign-in makes a new client), kept for SETTINGS_TTL_MS. */
const SETTINGS_TTL_MS = 5 * 60_000;
const cache = new WeakMap<Client, { at: number; promise: Promise<ClientSettings | null> }>();

/** Loads the client settings once per client and TTL; null when the API could not be reached. */
export function loadClientSettings(client: Client): Promise<ClientSettings | null> {
  const cached = cache.get(client);
  if (cached !== undefined && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.promise;
  const promise = marketplaceSettingsClient({ client })
    .then(({ data }) => data ?? null)
    .catch(() => null)
    .then((value) => {
      if (value === null) cache.delete(client); // Try again next time.
      return value;
    });
  cache.set(client, { at: Date.now(), promise });
  return promise;
}

/** The client settings; null while loading or when they could not be loaded. */
export function useClientSettings(client: Client): ClientSettings | null {
  const [settings, setSettings] = useState<ClientSettings | null>(null);
  useEffect(() => {
    let active = true;
    void loadClientSettings(client).then((value) => {
      if (active) setSettings(value);
    });
    return () => {
      active = false;
    };
  }, [client]);
  return settings;
}
