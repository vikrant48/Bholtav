import type { OrderRole } from '@bholtav/validation';

/** Order and payout queries live under `['me', …]` (cleared on sign-out). */
export const orderKeys = {
  all: ['me', 'orders'] as const,
  lists: ['me', 'orders', 'list'] as const,
  list: (role: OrderRole) => ['me', 'orders', 'list', role] as const,
  detail: (id: string) => ['me', 'orders', 'detail', id] as const,
  purchaseOptionsAll: ['me', 'orders', 'purchase-options'] as const,
  purchaseOptions: (listingId: string) => ['me', 'orders', 'purchase-options', listingId] as const,
  relistable: ['me', 'orders', 'relistable'] as const,
  payout: ['me', 'payout-account'] as const,
};
