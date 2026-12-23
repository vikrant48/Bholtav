'use client';

import type { ChatOffer, OfferAction } from '@bholtav/validation';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Dialog } from '@/components/Dialog';
import { useAuth } from '@/lib/auth/AuthProvider';
import { offerStatusText } from '@/lib/chat/chat';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { runNegotiationCommand, type NegotiationCommand } from '@/lib/offers/offer-api';
import { durationText, offerCardAmount } from '@/lib/offers/offers';
import { useIdempotencyKeys, useNow } from '@/lib/offers/use-offer-action';
import { formatPrice } from '@/lib/sell/format';
import { useOfferCardContext } from './OfferCardContext';
import { OfferRangeDialog } from './OfferRangeDialog';
import styles from './Offers.module.css';
import { SellerPriceDialog } from './SellerPriceDialog';

type OpenDialog =
  | 'seller_accept'
  | 'seller_counter'
  | 'seller_decline'
  | 'buyer_accept'
  | 'buyer_counter'
  | 'buyer_withdraw'
  | null;

/** The dialog each (role, action) opens. */
function dialogFor(role: 'buyer' | 'seller', action: OfferAction): OpenDialog {
  if (role === 'seller') {
    if (action === 'accept') return 'seller_accept';
    if (action === 'counter') return 'seller_counter';
    if (action === 'decline') return 'seller_decline';
    return null;
  }
  if (action === 'accept') return 'buyer_accept';
  if (action === 'counter') return 'buyer_counter';
  if (action === 'withdraw') return 'buyer_withdraw';
  return null;
}

/**
 * One offer card in a chat (Step 15): the buyer's range or the seller's counter, round x of max,
 * its status, the time left while pending, a "Backup offer" badge, and the viewer's buttons (only
 * those the API lists in `allowedActions`). Every action sends its own Idempotency-Key, disables
 * the buttons while it runs, and shows the server's error code translated.
 */
export function OfferCard({ offer }: { offer: ChatOffer }) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const context = useOfferCardContext();
  const now = useNow();
  const keys = useIdempotencyKeys();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = offerCardAmount(offer, language, t);
  const pending = offer.status === 'pending';
  const expiredLocally = pending && offer.expiresAt !== null && Date.parse(offer.expiresAt) <= now;
  const role = context?.role ?? null;
  const actions = context === null || role === null || !pending ? [] : offer.allowedActions;
  const reservationHours = context?.settings?.reservationHours ?? null;

  const run = async (command: NegotiationCommand) => {
    if (context === null || busy) return;
    setBusy(true);
    setError(null);
    const key = keys.keyFor(`${offer.offerId}:${JSON.stringify(command)}`);
    const result = await runNegotiationCommand(client, offer.negotiationId, command, key);
    keys.settle(result.ok ? null : result.key);
    setBusy(false);
    if (result.ok) {
      setDialog(null);
      context.onNegotiation(result.data);
      return;
    }
    setError(result.key);
    context.onStale(offer.negotiationId);
  };

  const close = () => {
    if (busy) return;
    setDialog(null);
    setError(null);
  };

  const actionLabel = (action: OfferAction): string => {
    if (role === 'seller') {
      if (action === 'accept') return t('offer.action.accept');
      if (action === 'counter') return t('offer.action.counter');
      return t('offer.action.decline');
    }
    if (action === 'accept') {
      return offer.pricePaise === null
        ? t('offer.action.accept')
        : t('offer.action.accept_at', { price: formatPrice(offer.pricePaise, language) });
    }
    if (action === 'counter') return t('offer.action.counter_back');
    return t('offer.action.withdraw');
  };

  return (
    <span className={styles.card} data-offer-status={offer.status}>
      <span className={styles.cardTop}>
        <span className={styles.cardTitle}>{t('offer.card.title')}</span>
        {offer.isBackup && pending ? (
          <span className={styles.badge}>{t('offer.card.backup')}</span>
        ) : null}
      </span>
      {amount === null ? null : <span className={styles.amount}>{amount}</span>}
      <span className={styles.line}>
        {t('offer.card.round', { round: offer.round, max: offer.maxRounds })}
      </span>
      {offer.message === null ? null : (
        <span className={styles.line}>{t('offer.card.your_note', { message: offer.message })}</span>
      )}
      <span className={styles.line}>
        {offer.status === 'accepted' && offer.acceptedPricePaise !== null
          ? t('offer.card.accepted_at', { price: formatPrice(offer.acceptedPricePaise, language) })
          : offerStatusText(offer, t)}
      </span>
      {offer.declinedAutomatically ? (
        <span className={styles.line}>{t('offer.card.declined_automatically')}</span>
      ) : null}
      {pending && offer.expiresAt !== null ? (
        <span className={styles.line}>
          {expiredLocally
            ? t('offer.status.expired')
            : t('offer.card.expires_in', { time: durationText(offer.expiresAt, now, t) })}
        </span>
      ) : null}
      {actions.length === 0 || role === null ? null : (
        <span className={styles.actions} role="group" aria-label={t('offer.card.actions_label')}>
          {actions.map((action) => (
            <Button
              key={action}
              inline
              variant={action === 'accept' ? 'primary' : 'secondary'}
              disabled={busy || expiredLocally}
              onClick={() => {
                setError(null);
                setDialog(dialogFor(role, action));
              }}
            >
              {actionLabel(action)}
            </Button>
          ))}
        </span>
      )}
      {error === null || dialog !== null ? null : (
        <span className={styles.cardError} role="alert">
          {translateCode(error)}
        </span>
      )}

      {context !== null &&
      (dialog === 'seller_accept' || dialog === 'seller_counter') &&
      offer.minPaise !== null &&
      offer.maxPaise !== null ? (
        <SellerPriceDialog
          mode={dialog === 'seller_accept' ? 'accept' : 'counter'}
          minPaise={offer.minPaise}
          maxPaise={offer.maxPaise}
          askingPaise={context.askingPaise}
          reservationHours={reservationHours}
          busy={busy}
          error={error}
          onSubmit={(pricePaise) => {
            void run(
              dialog === 'seller_accept'
                ? { action: 'accept', pricePaise }
                : { action: 'counter_price', pricePaise },
            );
          }}
          onClose={close}
        />
      ) : null}

      {context !== null && dialog === 'buyer_counter' && context.askingPaise !== null ? (
        <OfferRangeDialog
          mode="counter"
          askingPaise={context.askingPaise}
          settings={context.settings}
          dealAccepted={context.dealAccepted}
          backup={offer.isBackup}
          busy={busy}
          error={error}
          onSubmit={(range) => {
            void run({ action: 'counter_range', range });
          }}
          onClose={close}
        />
      ) : null}

      {dialog === 'buyer_accept' ? (
        <Dialog
          title={t('offer.accept.title')}
          closeLabel={t('common.close')}
          onClose={close}
          footer={
            <span className={styles.footer}>
              <Button inline variant="secondary" onClick={close} disabled={busy}>
                {t('common.cancel')}
              </Button>
              <Button
                inline
                busy={busy}
                onClick={() => {
                  void run({ action: 'accept_counter' });
                }}
              >
                {busy ? t('offer.card.sending') : actionLabel('accept')}
              </Button>
            </span>
          }
        >
          <p className={styles.intro}>
            {offer.pricePaise === null || reservationHours === null
              ? (amount ?? '')
              : t('offer.accept.confirm_buyer', {
                  price: formatPrice(offer.pricePaise, language),
                  hours: reservationHours,
                })}
          </p>
          {error === null ? null : (
            <p className={styles.error} role="alert">
              {translateCode(error)}
            </p>
          )}
        </Dialog>
      ) : null}

      <ConfirmDialog
        open={dialog === 'seller_decline' || dialog === 'buyer_withdraw'}
        title={t(
          dialog === 'seller_decline'
            ? 'offer.confirm.decline_title'
            : 'offer.confirm.withdraw_title',
        )}
        body={t(
          dialog === 'seller_decline'
            ? 'offer.confirm.decline_body'
            : 'offer.confirm.withdraw_body',
        )}
        confirmLabel={t(
          dialog === 'seller_decline' ? 'offer.action.decline' : 'offer.action.withdraw',
        )}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => {
          void run(dialog === 'seller_decline' ? { action: 'decline' } : { action: 'withdraw' });
        }}
        onCancel={close}
      >
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </ConfirmDialog>
    </span>
  );
}
