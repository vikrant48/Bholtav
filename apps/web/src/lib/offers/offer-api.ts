import {
  marketplaceSettingsGet,
  offersAccept,
  offersCancelReservation,
  offersCounter,
  offersDecline,
  offersGet,
  offersList,
  offersOfferState,
  offersStart,
  offersWithdraw,
  type Client,
} from '@bholtav/api-client';
import type {
  BuyerCounterRequest,
  ListingOfferState,
  MarketplaceSettings,
  NegotiationView,
  StartNegotiationRequest,
} from '@bholtav/validation';
import { useEffect, useState } from 'react';
import { apiError } from '@/lib/api-error';

/*
 * The offer endpoints (Step 15) as small calls that never throw: `{ ok: true, data }` or
 * `{ ok: false, key }` with the error code to translate. Every POST sends the caller's
 * `Idempotency-Key`, so retrying the same action never acts twice.
 */

/** A failure may carry when to try again (new-account offer limit, Step 19). */
export type OfferResult<T> = { ok: true; data: T } | { ok: false; key: string; retryAt?: string };

async function call<T>(
  request: () => Promise<{ data?: T | undefined; error?: unknown; response?: Response }>,
): Promise<OfferResult<T>> {
  try {
    const { data, error } = await request();
    if (data === undefined) {
      const info = apiError(error);
      return {
        ok: false,
        key: info.key,
        ...(info.retryAt === undefined ? {} : { retryAt: info.retryAt }),
      };
    }
    return { ok: true, data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

export function fetchOfferState(
  client: Client,
  listingId: string,
): Promise<OfferResult<ListingOfferState>> {
  return call(() => offersOfferState({ client, path: { id: listingId } }));
}

export function fetchNegotiation(
  client: Client,
  negotiationId: string,
): Promise<OfferResult<NegotiationView>> {
  return call(() => offersGet({ client, path: { id: negotiationId } }));
}

export function startNegotiation(
  client: Client,
  listingId: string,
  body: StartNegotiationRequest,
  idempotencyKey: string,
): Promise<OfferResult<NegotiationView>> {
  return call(() =>
    offersStart({
      client,
      path: { id: listingId },
      headers: { 'Idempotency-Key': idempotencyKey },
      body,
    }),
  );
}

/** What a member does on a pending offer. */
export type NegotiationCommand =
  | { action: 'accept'; pricePaise: number }
  | { action: 'accept_counter' }
  | { action: 'counter_price'; pricePaise: number }
  | { action: 'counter_range'; range: BuyerCounterRequest }
  | { action: 'decline' }
  | { action: 'withdraw' };

export function runNegotiationCommand(
  client: Client,
  negotiationId: string,
  command: NegotiationCommand,
  idempotencyKey: string,
): Promise<OfferResult<NegotiationView>> {
  const base = {
    client,
    path: { id: negotiationId },
    headers: { 'Idempotency-Key': idempotencyKey },
  };
  switch (command.action) {
    case 'accept':
      return call(() => offersAccept({ ...base, body: { pricePaise: command.pricePaise } }));
    case 'accept_counter':
      return call(() => offersAccept({ ...base, body: {} }));
    case 'counter_price':
      return call(() => offersCounter({ ...base, body: { pricePaise: command.pricePaise } }));
    case 'counter_range':
      return call(() => offersCounter({ ...base, body: command.range }));
    case 'decline':
      return call(() => offersDecline(base));
    case 'withdraw':
      return call(() => offersWithdraw(base));
  }
}

/** Cancels a reservation (its buyer or the seller). The API answers 204. */
export async function cancelReservation(
  client: Client,
  reservationId: string,
  idempotencyKey: string,
): Promise<OfferResult<null>> {
  try {
    const { error, response } = await offersCancelReservation({
      client,
      path: { id: reservationId },
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {},
    });
    if (response?.ok !== true) return { ok: false, key: apiError(error).key };
    return { ok: true, data: null };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

/** Pages read for the "open offers" counts of My listings, at most. */
const MAX_OPEN_OFFER_PAGES = 5;
const OPEN_OFFER_PAGE_SIZE = 100;

/**
 * The seller's open negotiations (for per-listing counts): up to MAX_OPEN_OFFER_PAGES pages.
 * Resolves with what it could read; an error on the first page resolves with an error.
 */
export async function fetchOpenSellerNegotiations(
  client: Client,
): Promise<OfferResult<NegotiationView[]>> {
  const items: NegotiationView[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_OPEN_OFFER_PAGES; page += 1) {
    const result: OfferResult<{ items: NegotiationView[]; nextCursor: string | null }> = await call(
      () =>
        offersList({
          client,
          query: {
            role: 'seller',
            open: 'true',
            limit: String(OPEN_OFFER_PAGE_SIZE),
            ...(cursor === null ? {} : { cursor }),
          },
        }),
    );
    if (!result.ok) return page === 0 ? result : { ok: true, data: items };
    items.push(...result.data.items);
    cursor = result.data.nextCursor;
    if (cursor === null) break;
  }
  return { ok: true, data: items };
}

/** Settings per API client (a new sign-in makes a new client), kept for SETTINGS_TTL_MS. */
const SETTINGS_TTL_MS = 5 * 60_000;
const settingsCache = new WeakMap<
  Client,
  { at: number; promise: Promise<MarketplaceSettings | null> }
>();

/** GET /v1/settings/marketplace (public), shared by every form of the page. */
export function loadMarketplaceSettings(client: Client): Promise<MarketplaceSettings | null> {
  const cached = settingsCache.get(client);
  if (cached !== undefined && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.promise;
  const promise = call(() => marketplaceSettingsGet({ client })).then((result) => {
    if (result.ok) return result.data;
    settingsCache.delete(client); // Try again next time.
    return null;
  });
  settingsCache.set(client, { at: Date.now(), promise });
  return promise;
}

/** The marketplace settings (minimum offer %, proposals, hours…); null while loading or offline. */
export function useMarketplaceSettings(client: Client): MarketplaceSettings | null {
  const [settings, setSettings] = useState<MarketplaceSettings | null>(null);
  useEffect(() => {
    let active = true;
    void loadMarketplaceSettings(client).then((value) => {
      if (active) setSettings(value);
    });
    return () => {
      active = false;
    };
  }, [client]);
  return settings;
}
