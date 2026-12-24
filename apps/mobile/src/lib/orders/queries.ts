import {
  type CheckoutSession,
  type Client,
  listingsRelist,
  type MyListing,
  type Order as ApiOrder,
  ordersCancel,
  ordersCheckoutSession,
  ordersConfirmReceived,
  ordersCreate,
  ordersDispute,
  ordersGet,
  ordersHandedOver,
  ordersList,
  ordersMarkCompleted,
  type OrdersPage,
  ordersPurchaseOptions,
  ordersReportProblem,
  type PayoutAccount as ApiPayoutAccount,
  payoutAccountsCreate,
  payoutAccountsGet,
  payoutAccountsRefresh,
  payoutAccountsUpdate,
  type PurchaseOptions as ApiPurchaseOptions,
  reviewsCreate,
} from '@bholtav/api-client';
import type {
  CreateOrderRequest,
  CreatePayoutAccountRequest,
  CreateReviewRequest,
  DisputeRequest,
  Order,
  OrderRole,
  PayoutAccount,
  PurchaseOptions,
  Review,
} from '@bholtav/validation';
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import { ApiRequestError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { chatKeys } from '@/lib/chat/queries';
import { ActionKeys } from '@/lib/offers/action-keys';
import { offerKeys } from '@/lib/offers/queries';
import { listingKeys, unwrap } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';
import { trustKeys } from '@/lib/trust/queries';
import { relistableListingIds, withSentReview } from './format';
import { orderKeys } from './keys';

export { orderKeys } from './keys';

/*
 * The generated client loses `null` on nullable enums (OpenAPI 3.0 `nullable` + `enum`), e.g.
 * `Order.cancelReason` and `PurchaseOptions.reason`. The shared Zod types are exact and the
 * generated ones are assignable to them, so the app works with the shared types.
 */
function asOrder(order: ApiOrder): Order {
  return order;
}

function asPurchaseOptions(options: ApiPurchaseOptions): PurchaseOptions {
  return options;
}

function asPayoutAccount(account: ApiPayoutAccount): PayoutAccount {
  return account;
}

/** Pages of seller orders read to find relistable listings (50 each). */
const RELIST_MAX_PAGES = 3;
const RELIST_PAGE_SIZE = '50';

function useSignedIn(): boolean {
  return useAuth().status === 'signed-in';
}

/** Puts an order (the viewer's view) into the caches and refreshes what depends on it. */
export function applyOrder(queryClient: QueryClient, order: Order): void {
  queryClient.setQueryData(orderKeys.detail(order.id), order);
  void queryClient.invalidateQueries({ queryKey: orderKeys.lists });
  void queryClient.invalidateQueries({ queryKey: orderKeys.purchaseOptions(order.listingId) });
  void queryClient.invalidateQueries({ queryKey: orderKeys.relistable });
  void queryClient.invalidateQueries({ queryKey: offerKeys.listingStates });
  void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(order.conversationId) });
  void queryClient.invalidateQueries({ queryKey: chatKeys.messages(order.conversationId) });
  void queryClient.invalidateQueries({ queryKey: listingKeys.lists });
  // The public product page (reserved / sold).
  void queryClient.invalidateQueries({ queryKey: ['listing', order.listingId] });
}

/**
 * Runs a request with an `Idempotency-Key` that is reused when the same request is retried after
 * a network failure (see ActionKeys).
 */
async function withKey<T>(
  keys: ActionKeys,
  signature: string,
  send: (key: string) => Promise<T>,
): Promise<T> {
  try {
    const result = await send(keys.keyFor(signature));
    keys.settled(signature);
    return result;
  } catch (error) {
    keys.settled(signature, error);
    throw error;
  }
}

/** GET /v1/listings/{id}/purchase-options: Buy now / complete purchase, Secure Pay and the fee. */
export function usePurchaseOptions(listingId: string | null, enabled: boolean) {
  const { manager } = useServices();
  return useQuery({
    queryKey: orderKeys.purchaseOptions(listingId ?? ''),
    queryFn: async (): Promise<PurchaseOptions> =>
      asPurchaseOptions(
        await unwrap(
          ordersPurchaseOptions({ client: manager.client, path: { id: listingId ?? '' } }),
        ),
      ),
    enabled: useSignedIn() && enabled && listingId !== null,
  });
}

/** POST /v1/orders: Buy now, or complete the purchase of the viewer's reservation. */
export function useCreateOrder(newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: async (body: CreateOrderRequest): Promise<Order> =>
      asOrder(
        await withKey(keys, JSON.stringify(['create', body]), (key) =>
          unwrap(
            ordersCreate({ client: manager.client, headers: { 'Idempotency-Key': key }, body }),
          ),
        ),
      ),
    onSuccess: (order) => {
      applyOrder(queryClient, order);
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
    },
    onError: (_error, body) => {
      // Reserved meanwhile, Secure Pay switched off, already open…: show the latest options.
      void queryClient.invalidateQueries({ queryKey: orderKeys.purchaseOptions(body.listingId) });
    },
  });
}

/** POST /v1/orders/{id}/checkout-session: a short-lived link to the website checkout page. */
export function useCheckoutSession(newKey: () => string) {
  const { manager } = useServices();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: (orderId: string): Promise<CheckoutSession> =>
      withKey(keys, JSON.stringify(['checkout', orderId]), (key) =>
        unwrap(
          ordersCheckoutSession({
            client: manager.client,
            path: { id: orderId },
            headers: { 'Idempotency-Key': key },
          }),
        ),
      ),
  });
}

/** GET /v1/orders/{id}: one of the viewer's orders (404 for anyone else). */
export function useOrder(id: string | null) {
  const { manager } = useServices();
  return useQuery({
    queryKey: orderKeys.detail(id ?? ''),
    queryFn: async (): Promise<Order> =>
      asOrder(await unwrap(ordersGet({ client: manager.client, path: { id: id ?? '' } }))),
    enabled: useSignedIn() && id !== null,
  });
}

/** GET /v1/me/orders?role=…: the viewer's orders as buyer or seller, newest first. */
export function useOrderPages(role: OrderRole) {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: orderKeys.list(role),
    queryFn: async ({ pageParam }): Promise<{ items: Order[]; nextCursor: string | null }> => {
      const page: OrdersPage = await unwrap(
        ordersList({
          client: manager.client,
          query: pageParam === null ? { role } : { role, cursor: pageParam },
        }),
      );
      return { items: page.items.map(asOrder), nextCursor: page.nextCursor };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: useSignedIn(),
  });
}

/** An order action and its body (dispute and report problem send a reason and description). */
export type OrderActionRequest =
  | { action: 'cancel' | 'mark_handed_over' | 'confirm_received' | 'mark_completed' }
  | { action: 'dispute' | 'report_problem'; body: DisputeRequest };

function sendOrderAction(
  client: Client,
  orderId: string,
  request: OrderActionRequest,
  key: string,
): Promise<ApiOrder> {
  const common = { client, path: { id: orderId }, headers: { 'Idempotency-Key': key } };
  switch (request.action) {
    case 'cancel':
      return unwrap(ordersCancel(common));
    case 'mark_handed_over':
      return unwrap(ordersHandedOver(common));
    case 'confirm_received':
      return unwrap(ordersConfirmReceived(common));
    case 'mark_completed':
      return unwrap(ordersMarkCompleted(common));
    case 'dispute':
      return unwrap(ordersDispute({ ...common, body: request.body }));
    case 'report_problem':
      return unwrap(ordersReportProblem({ ...common, body: request.body }));
  }
}

/**
 * Hand-over, confirm, mark completed, dispute, report a problem or cancel. The answer replaces the
 * order at once; a refusal because the order changed meanwhile reloads it.
 */
export function useOrderAction(orderId: string, newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: async (request: OrderActionRequest): Promise<Order> =>
      asOrder(
        await withKey(keys, JSON.stringify([orderId, request]), (key) =>
          sendOrderAction(manager.client, orderId, request, key),
        ),
      ),
    onSuccess: (order) => {
      applyOrder(queryClient, order);
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status !== undefined && error.status >= 404) {
        void queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) });
      }
    },
  });
}

/**
 * POST /v1/orders/{id}/review: rate the other side of a completed order (once). The order screen
 * shows the own review at once (still hidden from others); the order is then reloaded, because the
 * other side's review becomes visible when they had already rated.
 */
export function useCreateReview(orderId: string, newKey: () => string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const [keys] = useState(() => new ActionKeys(newKey));
  return useMutation({
    mutationFn: (body: CreateReviewRequest): Promise<Review> =>
      withKey(keys, JSON.stringify(['review', orderId, body]), (key) =>
        unwrap(
          reviewsCreate({
            client: manager.client,
            path: { id: orderId },
            headers: { 'Idempotency-Key': key },
            body,
          }),
        ),
      ),
    onSuccess: (review) => {
      queryClient.setQueryData<Order>(orderKeys.detail(orderId), (current) =>
        current === undefined ? current : withSentReview(current, review),
      );
      void queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) });
      void queryClient.invalidateQueries({ queryKey: orderKeys.lists });
      void queryClient.invalidateQueries({ queryKey: trustKeys.users });
    },
    onError: (error) => {
      // Already rated (another device) or the time ran out: show the latest state.
      if (error instanceof ApiRequestError && error.status !== undefined && error.status >= 404) {
        void queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) });
      }
    },
  });
}

/** Listing IDs whose latest order ended refunded (the seller may relist them). */
export function useRelistableListingIds(enabled: boolean) {
  const { manager } = useServices();
  return useQuery({
    queryKey: orderKeys.relistable,
    queryFn: async (): Promise<Set<string>> => {
      const orders: Order[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < RELIST_MAX_PAGES; page += 1) {
        const result: OrdersPage = await unwrap(
          ordersList({
            client: manager.client,
            query: {
              role: 'seller',
              limit: RELIST_PAGE_SIZE,
              ...(cursor === null ? {} : { cursor }),
            },
          }),
        );
        orders.push(...result.items.map(asOrder));
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      return relistableListingIds(orders);
    },
    enabled: useSignedIn() && enabled,
  });
}

/** POST /v1/listings/{id}/relist: a sold listing whose order was refunded is active again. */
export function relistListing(client: Client, id: string): Promise<MyListing> {
  return unwrap(listingsRelist({ client, path: { id } }));
}

/** GET /v1/me/payout-account: the seller's Secure Pay account, or null when not set up. */
export function usePayoutAccount() {
  const { manager } = useServices();
  return useQuery({
    queryKey: orderKeys.payout,
    queryFn: async (): Promise<PayoutAccount | null> => {
      try {
        return asPayoutAccount(await unwrap(payoutAccountsGet({ client: manager.client })));
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) return null;
        throw error;
      }
    },
    enabled: useSignedIn(),
  });
}

/**
 * POST /v1/me/payout-account (KYC; also sent again while Razorpay asks for clarification, Step 20). The full PAN and bank account number go to the API, which
 * passes them to Razorpay; they are never kept in the app's caches (the screen resets the
 * mutation after it settles, and `gcTime: 0` drops it).
 */
export function useCreatePayoutAccount() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreatePayoutAccountRequest): Promise<PayoutAccount> =>
      asPayoutAccount(await unwrap(payoutAccountsCreate({ client: manager.client, body }))),
    // The request body (full PAN and account number) is dropped as soon as nobody observes it.
    gcTime: 0,
    onSuccess: (account) => {
      queryClient.setQueryData(orderKeys.payout, account);
    },
  });
}

/** PATCH /v1/me/payout-account: the Secure Pay switch (only when the account is active). */
export function useUpdatePayoutSettings() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (securePayEnabled: boolean): Promise<PayoutAccount> =>
      asPayoutAccount(
        await unwrap(payoutAccountsUpdate({ client: manager.client, body: { securePayEnabled } })),
      ),
    onSuccess: (account) => {
      queryClient.setQueryData(orderKeys.payout, account);
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: orderKeys.payout });
    },
  });
}

/** POST /v1/me/payout-account/refresh: asks Razorpay for the latest status. */
export function useRefreshPayoutAccount() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<PayoutAccount> =>
      asPayoutAccount(await unwrap(payoutAccountsRefresh({ client: manager.client }))),
    onSuccess: (account) => {
      queryClient.setQueryData(orderKeys.payout, account);
    },
  });
}
