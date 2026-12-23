'use client';

import { useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { BuySheet } from '@/components/orders/BuySheet';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { cancelReservation } from '@/lib/offers/offer-api';
import { durationText, momentText, type ReservationBanner as Banner } from '@/lib/offers/offers';
import { useIdempotencyKeys, useNow } from '@/lib/offers/use-offer-action';
import { useBuyFlow } from '@/lib/orders/use-buy-flow';
import styles from './Offers.module.css';

export interface ReservationBannerProps {
  banner: Banner;
  /** The chat's listing (the reserved buyer completes its purchase from here). */
  listingId: string;
  /** The reservation was cancelled here: reload the chat's state. */
  onCancelled: () => void;
}

/**
 * The chat's reservation notice (Step 15): "Reserved for you until …" for the buyer, with
 * "Complete purchase" (the buy sheet, Step 17), "Reserved for the buyer until …" for the seller, both
 * with the time left and "Cancel reservation"; or, for a backup buyer, "Reserved – you can still
 * make a backup offer".
 */
export function ReservationBanner({ banner, listingId, onCancelled }: ReservationBannerProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const now = useNow();
  const keys = useIdempotencyKeys();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buy = useBuyFlow(listingId);

  if (banner.kind === 'backup') {
    return (
      <div className={styles.banner} role="status">
        <span className={styles.bannerText}>
          <span className={styles.bannerTitle}>{t('offer.reserved.for_other')}</span>
        </span>
      </div>
    );
  }

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await cancelReservation(
      client,
      banner.reservationId,
      keys.keyFor(`cancel:${banner.reservationId}`),
    );
    keys.settle(result.ok ? null : result.key);
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    setConfirming(false);
    onCancelled();
  };

  const until = momentText(banner.expiresAt, language, new Date(now));
  return (
    <div className={styles.banner} role="status">
      <span className={styles.bannerText}>
        <span className={styles.bannerTitle}>
          {banner.kind === 'for_you'
            ? t('offer.reserved.for_you', { time: until })
            : t('offer.reserved.seller', { time: until })}
        </span>
        <span>
          {t('offer.reserved.time_left', { time: durationText(banner.expiresAt, now, t) })}
        </span>
        {banner.kind === 'for_you' ? <span>{t('offer.reserved.buy_now_soon')}</span> : null}
      </span>
      {banner.kind === 'for_you' ? (
        <Button inline busy={buy.busy} onClick={buy.start}>
          {t('buy.complete_purchase')}
        </Button>
      ) : null}
      <Button
        inline
        variant="secondary"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        {t('offer.action.cancel_reservation')}
      </Button>
      {buy.refusal === null ? null : (
        <p className={styles.error} role="alert">
          {translateCode(buy.refusal)}
        </p>
      )}
      {buy.options === null ? null : (
        <BuySheet listingId={listingId} options={buy.options} onClose={buy.close} />
      )}
      {error === null || confirming ? null : (
        <p className={styles.error} role="alert">
          {translateCode(error)}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title={t('offer.confirm.cancel_reservation_title')}
        body={t('offer.confirm.cancel_reservation_body')}
        confirmLabel={t('offer.action.cancel_reservation')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          void cancel();
        }}
        onCancel={() => {
          if (!busy) setConfirming(false);
        }}
      >
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
