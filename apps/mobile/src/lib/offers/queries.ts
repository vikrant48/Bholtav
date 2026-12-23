import {
  type BuyerCounterRequest,
  type Client,
  type Conversation,
  type ListingOfferState as ApiListingOfferState,
  type MarketplaceSettings,
  marketplaceSettingsGet,
  type Negotiation,
  type NegotiationsPage,
  offersAccept,
  offersCancelReservation,
  offersCounter,
  offersDecline,
  offersGet,
  offersList,
  offersOfferState,
  offersStart,
  offersWithdraw,
  type SellerCounterRequest,
  type StartNegotiationRequest,
} from '@bholtav/api-client';
import type { ListingOfferState, NegotiationView } from '@bholtav/validation';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiRequestError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import {
  addMessages,
  type ConversationPages,
  type MessagePages,
  newestMessage,
} from '@/lib/chat/cache';
import { chatKeys, fetchMessagesAfter } from '@/lib/chat/queries';
import { unwrap, unwrapEmpty } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';
import { ActionKeys } from './action-keys';
import {
  listWithDealAccepted,
  messagesWithNegotiation,
  openOfferCounts,
  withDealAccepted,
} from './cache';

/** Offer queries live under `['me', …]` (cleared on sign-out); the public settings do not. */
export const offerKeys = {
  all: ['me', 'offers'] as const,
  listingStates: ['me', 'offers', 'listing-state'] as const,
  listingState: (listingId: string) => ['me', 'offers', 'listing-state', listingId] as const,
  negotiation: (id: string) => ['me', 'offers', 'negotiation', id] as const,
  openCounts: ['me', 'offers', 'open-counts'] as const,
  settings: ['settings', 'marketplace'] as const,
};

/** The API caches the settings for 5 minutes; so does the app. */
const SETTINGS_STALE_MS = 5 * 60_000;
/** Pages of open negotiations read for the "My listings" counts (100 each). */
const OPEN_COUNT_MAX_PAGES = 5;
const OPEN_COUNT_PAGE_SIZE = '100';

/*
 * The generated client loses `null` on nullable enums (OpenAPI 3.0 `nullable` + `enum`), e.g.
 * `Negotiation.closedReason` and `ListingOfferState.reason`. The shared Zod types are exact, and the
 * generated ones are assignable to them, so the app works with the shared types.
 */
function asNegotiation(negotiation: Negotiation): NegotiationView {
  return negotiation;
}

function asOfferState(state: ApiListingOfferState): ListingOfferState {
  return state;
}

function useSignedIn(): boolean {
  return useAuth().status === 'signed-in';
}

/** GET /v1/settings/marketplace: minimum offer %, proposals, expiry and reservation hours. */
export function useMarketplaceSettings() {
  const { manager } = useServices();
  return useQuery({
    queryKey: offerKeys.settings,
    queryFn: (): Promise<MarketplaceSettings> =>
      unwrap(marketplaceSettingsGet({ client: manager.client })),
    staleTime: SETTINGS_STALE_MS,
  });
}

/** GET /v1/listings/{id}/offer-state: whether the viewer can make an offer, and the reservation. */
export function useListingOfferState(listingId: string | null, enabled: boolean) {
  const { manager } = useServices();
  return useQuery({
    queryKey: offerKeys.listingState(listingId ?? ''),
    queryFn: async (): Promise<ListingOfferState> =>
      asOfferState(
        await unwrap(offersOfferState({ client: manager.client, path: { id: listingId ?? '' } })),
      ),
    enabled: useSignedIn() && enabled && listingId !== null,
  });
}

/** One negotiation (the chat's current one: reservation banner). */
export function useNegotiation(id: string | null) {
  const { manager } = useServices();
  return useQuery({
    queryKey: offerKeys.negotiation(id ?? ''),
    queryFn: async (): Promise<NegotiationView> =>
      asNegotiation(await unwrap(offersGet({ client: manager.client, path: { id: id ?? '' } }))),
    enabled: useSignedIn() && id !== null,
  });
}

/** Open offers per listing for the seller's "My listings" (from their open negotiations). */
export function useOpenOfferCounts(enabled: boolean) {
  const { manager } = useServices();
  return useQuery({
    queryKey: offerKeys.openCounts,
    queryFn: async (): Promise<Map<string, number>> => {
      const negotiations: NegotiationView[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < OPEN_COUNT_MAX_PAGES; page += 1) {
        const result: NegotiationsPage = await unwrap(
          offersList({
            client: manager.client,
            query: {
              role: 'seller',
              open: 'true',
              limit: OPEN_COUNT_PAGE_SIZE,
              ...(cursor === null ? {} : { cursor }),
            },
          }),
        );
        negotiations.push(...result.items.map(asNegotiation));
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      return openOfferCounts(negotiations);
    },
    enabled: useSignedIn() && enabled,
  });
}

/**
 * Puts a negotiation (the viewer's view) into every cache that shows it: the negotiation, its offer
 * cards, the chat's "deal accepted" flag; listing offer states and counts are fetched again.
 */
export function applyNegotiation(
  queryClient: QueryClient,
  conversationId: string,
  negotiation: NegotiationView,
): void {
  queryClient.setQueryData(offerKeys.negotiation(negotiation.id), negotiation);
  queryClient.setQueryData<MessagePages>(chatKeys.messages(conversationId), (current) =>
    messagesWithNegotiation(current, negotiation),
  );
  if (negotiation.status === 'accepted') {
    queryClient.setQueryData<Conversation>(chatKeys.conversation(conversationId), (current) =>
      current === undefined ? current : withDealAccepted(current),
    );
    queryClient.setQueryData<ConversationPages>(chatKeys.list, (current) =>
      listWithDealAccepted(current, conversationId),
    );
  }
  // The listing may have become reserved or active again.
  void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(conversationId) });
  void queryClient.invalidateQueries({ queryKey: offerKeys.listingState(negotiation.listingId) });
  void queryClient.invalidateQueries({ queryKey: offerKeys.openCounts });
}

/** Fetches the messages of a chat newer than the newest loaded one (new cards and notices). */
export async function refreshNewMessages(
  queryClient: QueryClient,
  client: Client,
  conversationId: string,
): Promise<void> {
  const key = chatKeys.messages(conversationId);
  const newest = newestMessage(queryClient.getQueryData<MessagePages>(key));
  if (newest === null) {
    await queryClient.invalidateQueries({ queryKey: key });
    return;
  }
  try {
    const missed = await fetchMessagesAfter(client, conversationId, newest.createdAt);
    queryClient.setQueryData<MessagePages>(key, (current) => addMessages(current, missed));
  } catch {
    await queryClient.invalidateQueries({ queryKey: key });
  }
}

/** POST /v1/listings/{id}/negotiations: the buyer's first offer (a range). */
export function useStartNegotiation(listingId: string, newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: async (body: StartNegotiationRequest): Promise<NegotiationView> => {
      const signature = JSON.stringify(['start', listingId, body]);
      try {
        const negotiation = await unwrap(
          offersStart({
            client: manager.client,
            path: { id: listingId },
            headers: { 'Idempotency-Key': keys.keyFor(signature) },
            body,
          }),
        );
        keys.settled(signature);
        return asNegotiation(negotiation);
      } catch (error) {
        keys.settled(signature, error);
        throw error;
      }
    },
    onSuccess: (negotiation) => {
      queryClient.setQueryData(offerKeys.negotiation(negotiation.id), negotiation);
      void queryClient.invalidateQueries({ queryKey: offerKeys.listingState(listingId) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
    },
    onError: () => {
      // Cooldown, limit, reserved, sold…: show the latest state.
      void queryClient.invalidateQueries({ queryKey: offerKeys.listingState(listingId) });
    },
  });
}

/** An action on a negotiation's pending offer, with its body. */
export type OfferActionRequest =
  | { action: 'accept'; negotiationId: string; pricePaise: number | null }
  | { action: 'counter'; negotiationId: string; body: SellerCounterRequest | BuyerCounterRequest }
  | { action: 'decline' | 'withdraw'; negotiationId: string };

function sendOfferAction(
  client: Client,
  request: OfferActionRequest,
  key: string,
): Promise<Negotiation> {
  const common = {
    client,
    path: { id: request.negotiationId },
    headers: { 'Idempotency-Key': key },
  };
  switch (request.action) {
    case 'accept':
      return unwrap(
        offersAccept({
          ...common,
          body: request.pricePaise === null ? {} : { pricePaise: request.pricePaise },
        }),
      );
    case 'counter':
      return unwrap(offersCounter({ ...common, body: request.body }));
    case 'decline':
      return unwrap(offersDecline(common));
    case 'withdraw':
      return unwrap(offersWithdraw(common));
  }
}

/**
 * Accept / counter / decline / withdraw in a chat. The answer updates the cards at once; new cards
 * and notices are fetched (they also arrive live). A refusal because the state changed meanwhile
 * (expired, reserved, someone else acted) reloads the negotiation and the new messages.
 */
export function useOfferAction(conversationId: string, newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: async (request: OfferActionRequest): Promise<NegotiationView> => {
      const signature = JSON.stringify(request);
      try {
        const negotiation = await sendOfferAction(manager.client, request, keys.keyFor(signature));
        keys.settled(signature);
        return asNegotiation(negotiation);
      } catch (error) {
        keys.settled(signature, error);
        throw error;
      }
    },
    onSuccess: (negotiation) => {
      applyNegotiation(queryClient, conversationId, negotiation);
      void refreshNewMessages(queryClient, manager.client, conversationId);
    },
    onError: (error, request) => {
      if (error instanceof ApiRequestError && error.status !== undefined && error.status >= 404) {
        void queryClient.invalidateQueries({
          queryKey: offerKeys.negotiation(request.negotiationId),
        });
        void queryClient.invalidateQueries({ queryKey: chatKeys.messages(conversationId) });
      }
    },
  });
}

/** POST /v1/reservations/{id}/cancel (the reserved buyer or the seller). */
export function useCancelReservation(conversationId: string, newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: async (input: { reservationId: string; negotiationId: string }) => {
      const signature = JSON.stringify(['cancel', input.reservationId]);
      try {
        await unwrapEmpty(
          offersCancelReservation({
            client: manager.client,
            path: { id: input.reservationId },
            headers: { 'Idempotency-Key': keys.keyFor(signature) },
            body: {},
          }),
        );
        keys.settled(signature);
      } catch (error) {
        keys.settled(signature, error);
        throw error;
      }
    },
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: offerKeys.negotiation(input.negotiationId) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(conversationId) });
      void queryClient.invalidateQueries({ queryKey: offerKeys.listingStates });
      void queryClient.invalidateQueries({ queryKey: offerKeys.openCounts });
      void refreshNewMessages(queryClient, manager.client, conversationId);
    },
  });
}
