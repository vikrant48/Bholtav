import type { Order } from '@bholtav/validation';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { offerKeys } from '@/lib/offers/queries';
import { useServices } from '@/lib/services';
import { checkoutPageUrl, orderReturnUrl } from './format';
import { orderKeys } from './keys';
import { useCheckoutSession } from './queries';

/** How a Secure Pay attempt ended, read from the order fetched again afterwards. */
export type SecurePayOutcome = 'paid' | 'not_paid';

/** Thrown when this build cannot open the checkout page (no checkout service). */
export class CheckoutUnavailableError extends Error {
  constructor() {
    super('Secure Pay checkout is not available in this build');
    this.name = 'CheckoutUnavailableError';
  }
}

/**
 * Pays a Secure Pay order: asks the API for a short-lived checkout link, opens the website
 * checkout page in an in-app browser and, when the buyer comes back (or closes it), fetches the
 * order again. Whether it is paid is decided by the server only (checkout verify + webhooks).
 */
export function useSecurePay(newKey: () => string) {
  const { checkout } = useServices();
  const queryClient = useQueryClient();
  const session = useCheckoutSession(newKey);
  const [busy, setBusy] = useState(false);

  const pay = async (orderId: string): Promise<SecurePayOutcome> => {
    if (checkout === undefined) throw new CheckoutUnavailableError();
    setBusy(true);
    try {
      const link = await session.mutateAsync(orderId);
      await checkout.openPayPage(
        checkoutPageUrl(checkout.siteUrl, link.url),
        orderReturnUrl(checkout.scheme, orderId),
      );
      await queryClient.refetchQueries({ queryKey: orderKeys.detail(orderId) });
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      void queryClient.invalidateQueries({ queryKey: offerKeys.listingStates });
      const order = queryClient.getQueryData<Order>(orderKeys.detail(orderId));
      if (order !== undefined) {
        void queryClient.invalidateQueries({ queryKey: ['listing', order.listingId] });
      }
      return order === undefined || order.status === 'awaiting_payment' ? 'not_paid' : 'paid';
    } finally {
      setBusy(false);
    }
  };

  return { pay, busy, available: checkout !== undefined };
}
