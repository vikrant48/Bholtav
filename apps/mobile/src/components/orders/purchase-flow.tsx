import type { PurchaseOptions } from '@bholtav/validation';
import { type ReactNode, useState } from 'react';
import { BuySheet } from '@/components/orders/buy-sheet';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useCreateOrder } from '@/lib/orders/queries';

/** Opens an order; `pay` starts the Secure Pay checkout on the order screen at once. */
export type OpenOrder = (orderId: string, options?: { pay?: boolean }) => void;

export interface PurchaseFlow {
  /**
   * Starts Buy now / "Complete purchase" with the listing's purchase options: opens the caller's
   * open order, or the method sheet. Returns a translated reason when buying is not possible.
   */
  start: (listingId: string, options: PurchaseOptions) => string | null;
  /** The method sheet while it is open (render it once in the screen). */
  sheet: ReactNode;
}

/**
 * Buy now and "Complete purchase" (product page and chat): the method sheet (meet in person or
 * Secure Pay), then POST /v1/orders with an `Idempotency-Key`, then the order screen (which opens
 * the checkout page for Secure Pay).
 */
export function usePurchaseFlow({
  newKey,
  onOpenOrder,
}: {
  newKey: () => string;
  onOpenOrder: OpenOrder;
}): PurchaseFlow {
  const { translateCode } = useI18n();
  const readError = useApiErrorReader();
  const create = useCreateOrder(newKey);
  const [target, setTarget] = useState<{ listingId: string; options: PurchaseOptions } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const start = (listingId: string, options: PurchaseOptions): string | null => {
    if (options.openOrderId !== null) {
      onOpenOrder(options.openOrderId);
      return null;
    }
    if (!options.buyNowAvailable) return translateCode(options.reason ?? 'order.not_allowed');
    setError(null);
    setTarget({ listingId, options });
    return null;
  };

  const close = () => {
    if (create.isPending) return;
    setTarget(null);
    setError(null);
  };

  const sheet =
    target === null ? null : (
      <BuySheet
        options={target.options}
        submitting={create.isPending}
        error={error}
        onClose={close}
        onSubmit={(method) => {
          setError(null);
          create.mutate(
            { listingId: target.listingId, method },
            {
              onSuccess: (order) => {
                setTarget(null);
                onOpenOrder(order.id, { pay: order.allowedActions.includes('pay') });
              },
              onError: (cause) => {
                setError(readError(cause).message);
              },
            },
          );
        }}
      />
    );

  return { start, sheet };
}
