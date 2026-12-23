'use client';

import { orderPath, type PurchaseOptions } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { fetchPurchaseOptions } from './order-api';

/**
 * "Buy now" / "Complete purchase": reads the listing's purchase options, then opens the buyer's
 * open order, says why buying is not possible, or opens the buy sheet (method choice).
 */
export function useBuyFlow(listingId: string) {
  const { client } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [options, setOptions] = useState<PurchaseOptions | null>(null);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const result = await fetchPurchaseOptions(client, listingId);
    setBusy(false);
    if (!result.ok) {
      setRefusal(result.key);
      return;
    }
    if (result.data.openOrderId !== null) {
      router.push(orderPath(result.data.openOrderId));
      return;
    }
    if (!result.data.buyNowAvailable) {
      setRefusal(result.data.reason ?? 'order.listing_unavailable');
      return;
    }
    setOptions(result.data);
  };

  return {
    busy,
    refusal,
    /** Set while the buy sheet is open. */
    options,
    start: () => {
      void start();
    },
    close: () => {
      setOptions(null);
    },
  };
}
