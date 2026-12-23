'use client';

import {
  lowestOfferPricePaise,
  MAX_OFFER_MESSAGE_LENGTH,
  type MarketplaceSettings,
} from '@bholtav/validation';
import { useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { validateRangeForm, type RangeFormErrors } from '@/lib/offers/offers';
import { formatPrice } from '@/lib/sell/format';
import styles from './Offers.module.css';

export interface OfferRangeDialogProps {
  /** `make`: the first offer (product page); `counter`: a buyer's counter back (chat). */
  mode: 'make' | 'counter';
  askingPaise: number;
  /** Null while loading: then the minimum hint is left out and the server checks the floor. */
  settings: MarketplaceSettings | null;
  /**
   * The lowest minimum and its % from the listing's offer state: used for the hint and the check
   * when `settings` is null.
   */
  floor?: { paise: number; percent: number } | null;
  /** A deal was accepted in this chat (contact details allowed in the note). */
  dealAccepted?: boolean;
  /** The listing is reserved for another buyer: this will be a backup offer. */
  backup?: boolean;
  busy: boolean;
  /** Error code of the last attempt. */
  error: string | null;
  onSubmit: (value: { minPaise: number; maxPaise: number; message?: string }) => void;
  onClose: () => void;
}

const EMPTY_ERRORS: RangeFormErrors = { min: null, max: null, message: null };

/**
 * The buyer's price range form: lowest and highest price in rupees and an optional note, checked
 * live with the shared rules (minimum offer % of the asking price, at most the asking price).
 */
export function OfferRangeDialog({
  mode,
  askingPaise,
  settings,
  floor = null,
  dealAccepted = false,
  backup = false,
  busy,
  error,
  onSubmit,
  onClose,
}: OfferRangeDialogProps) {
  const { t, translateCode, language } = useI18n();
  const formId = useId();
  const [minText, setMinText] = useState('');
  const [maxText, setMaxText] = useState('');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const result = validateRangeForm({
    minText,
    maxText,
    message,
    askingPaise,
    settings,
    floorPaise: floor?.paise ?? null,
    dealAccepted,
  });
  const errors = result.ok ? EMPTY_ERRORS : result.errors;
  // Field errors show once the field has text, or after a submit attempt.
  const shown = (text: string, key: string | null) =>
    key === null || (!submitted && text.trim() === '') ? null : translateCode(key);

  const minimum =
    settings !== null
      ? { paise: lowestOfferPricePaise(askingPaise, settings), percent: settings.minOfferPercent }
      : floor;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitted(true);
    if (!result.ok || busy) return;
    onSubmit(result.value);
  };

  return (
    <Dialog
      title={t(mode === 'make' ? 'offer.make.title' : 'offer.counter.title_buyer')}
      closeLabel={t('common.close')}
      onClose={onClose}
      variant="sheet"
      footer={
        <div className={styles.footer}>
          <Button inline variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button inline type="submit" form={formId} busy={busy}>
            {busy
              ? t('offer.make.sending')
              : t(mode === 'make' ? 'offer.make.send' : 'offer.counter.send')}
          </Button>
        </div>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <p className={styles.intro}>{t('offer.make.intro')}</p>
        {backup ? <p className={styles.note}>{t('offer.make.backup_note')}</p> : null}
        {mode === 'make' && settings !== null ? (
          <p className={styles.note}>
            {t('offer.make.rounds_note', { max: settings.maxBuyerProposals })}
          </p>
        ) : null}
        <TextField
          label={t('offer.make.min_label')}
          prefix="₹"
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('offer.make.rupees_placeholder')}
          value={minText}
          hint={
            minimum === null
              ? undefined
              : t('offer.make.minimum_hint', {
                  min: formatPrice(minimum.paise, language),
                  percent: minimum.percent,
                })
          }
          error={shown(minText, errors.min)}
          onChange={(event) => {
            setMinText(event.target.value);
          }}
        />
        <TextField
          label={t('offer.make.max_label')}
          prefix="₹"
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('offer.make.rupees_placeholder')}
          value={maxText}
          hint={t('offer.make.maximum_hint', { max: formatPrice(askingPaise, language) })}
          error={shown(maxText, errors.max)}
          onChange={(event) => {
            setMaxText(event.target.value);
          }}
        />
        <TextArea
          label={t('offer.make.message_label')}
          placeholder={t('offer.make.message_placeholder')}
          value={message}
          maxLength={MAX_OFFER_MESSAGE_LENGTH}
          rows={2}
          counter={t('chat.composer.counter', {
            count: message.length,
            max: MAX_OFFER_MESSAGE_LENGTH,
          })}
          error={shown(message, errors.message)}
          onChange={(event) => {
            setMessage(event.target.value);
          }}
        />
        {result.ok ? (
          <p className={styles.summary} aria-live="polite">
            {t('offer.make.range', {
              min: formatPrice(result.value.minPaise, language),
              max: formatPrice(result.value.maxPaise, language),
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
