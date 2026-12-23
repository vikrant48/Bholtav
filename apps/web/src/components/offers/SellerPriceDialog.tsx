'use client';

import { paiseToRupees } from '@bholtav/validation';
import { useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { validateSellerPrice, type PriceDialogMode } from '@/lib/offers/offers';
import { formatPrice } from '@/lib/sell/format';
import styles from './Offers.module.css';

export interface SellerPriceDialogProps {
  /** `accept`: a price inside the buyer's range; `counter`: one price above the buyer's maximum. */
  mode: PriceDialogMode;
  /** The buyer's range. */
  minPaise: number;
  maxPaise: number;
  /** The current asking price (the counter's cap); null when unknown. */
  askingPaise: number | null;
  /** `MarketplaceSettings.reservationHours`, for the accept confirmation (null while loading). */
  reservationHours: number | null;
  busy: boolean;
  error: string | null;
  onSubmit: (pricePaise: number) => void;
  onClose: () => void;
}

/** The seller's one-price form: accept at a price in the buyer's range, or counter. */
export function SellerPriceDialog({
  mode,
  minPaise,
  maxPaise,
  askingPaise,
  reservationHours,
  busy,
  error,
  onSubmit,
  onClose,
}: SellerPriceDialogProps) {
  const { t, translateCode, language } = useI18n();
  const formId = useId();
  // Accepting starts at the buyer's highest price.
  const [text, setText] = useState(mode === 'accept' ? String(paiseToRupees(maxPaise)) : '');
  const [submitted, setSubmitted] = useState(false);

  const result = validateSellerPrice({ mode, text, minPaise, maxPaise, askingPaise });
  const fieldError =
    result.ok || (!submitted && text.trim() === '') ? null : translateCode(result.key);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (!result.ok || busy) return;
    onSubmit(result.paise);
  };

  const hint =
    mode === 'accept'
      ? t('offer.accept.price_hint', {
          min: formatPrice(minPaise, language),
          max: formatPrice(maxPaise, language),
        })
      : askingPaise === null
        ? undefined
        : t('offer.counter.price_hint', {
            min: formatPrice(maxPaise, language),
            max: formatPrice(askingPaise, language),
          });

  return (
    <Dialog
      title={t(mode === 'accept' ? 'offer.accept.title' : 'offer.counter.title_seller')}
      closeLabel={t('common.close')}
      onClose={onClose}
      footer={
        <div className={styles.footer}>
          <Button inline variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button inline type="submit" form={formId} busy={busy}>
            {busy
              ? t('offer.card.sending')
              : mode === 'accept'
                ? t('offer.action.accept')
                : t('offer.counter.send')}
          </Button>
        </div>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <TextField
          label={t(mode === 'accept' ? 'offer.accept.price_label' : 'offer.counter.price_label')}
          prefix="₹"
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('offer.make.rupees_placeholder')}
          value={text}
          hint={hint}
          error={fieldError}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        {mode === 'accept' && result.ok && reservationHours !== null ? (
          <p className={styles.note} aria-live="polite">
            {t('offer.accept.confirm', {
              price: formatPrice(result.paise, language),
              hours: reservationHours,
            })}
          </p>
        ) : null}
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </form>
    </Dialog>
  );
}
