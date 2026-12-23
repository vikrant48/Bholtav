import {
  lowestOfferPricePaise,
  type MarketplaceSettings,
  MAX_OFFER_MESSAGE_LENGTH,
} from '@bholtav/validation';
import { useState } from 'react';
import { Text } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { type RangeFormErrors, validateRangeForm } from '@/lib/offers/offer-form';
import { formatPrice } from '@/lib/sell/format';
import { SheetFrame } from './sheet-frame';

export interface RangeSheetValue {
  minPaise: number;
  maxPaise: number;
  message?: string;
}

/**
 * A buyer proposal: lowest and highest price in rupees (the floor is the minimum offer % of the
 * asking price, the cap the asking price) and an optional note. Checked live with the shared rules;
 * a note with contact details is refused before a deal. Rendered only while open.
 */
export function RangeSheet({
  title,
  submitLabel,
  askingPaise,
  settings,
  dealAccepted,
  backup,
  showRoundsNote,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  submitLabel: string;
  /** The listing's current asking price. */
  askingPaise: number;
  settings: MarketplaceSettings;
  dealAccepted: boolean;
  /** The listing is reserved for another buyer: this will be a backup offer. */
  backup: boolean;
  /** First offer: say how many proposals a negotiation allows. */
  showRoundsNote: boolean;
  submitting: boolean;
  /** Translated error from the API. */
  error: string | null;
  onSubmit: (value: RangeSheetValue) => void;
  onClose: () => void;
}) {
  const { t, translateCode, language } = useI18n();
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
    dealAccepted,
  });
  const errors: RangeFormErrors = result.ok ? {} : result.errors;
  // Before the first submit, only show errors of fields the buyer has filled in.
  const shown = (field: keyof RangeFormErrors, text: string): string | undefined => {
    const code = errors[field];
    if (code === undefined || (!submitted && text.trim() === '')) return undefined;
    return translateCode(code);
  };

  const floor = lowestOfferPricePaise(askingPaise, settings);

  const submit = () => {
    setSubmitted(true);
    if (result.ok) onSubmit(result.value);
  };

  return (
    <SheetFrame title={title} onClose={onClose} testID="offer-range-sheet">
      <Text className="text-base text-text dark:text-text-dark">{t('offer.make.intro')}</Text>
      {backup ? <Notice tone="info" message={t('offer.make.backup_note')} /> : null}
      {error === null ? null : <Notice message={error} />}
      <TextField
        label={t('offer.make.min_label')}
        prefix="₹"
        value={minText}
        onChangeText={setMinText}
        keyboardType="number-pad"
        inputMode="numeric"
        hint={t('offer.make.minimum_hint', {
          min: formatPrice(floor, language),
          percent: settings.minOfferPercent,
        })}
        error={shown('min', minText)}
        testID="offer-min"
      />
      <TextField
        label={t('offer.make.max_label')}
        prefix="₹"
        value={maxText}
        onChangeText={setMaxText}
        keyboardType="number-pad"
        inputMode="numeric"
        hint={t('offer.make.maximum_hint', { max: formatPrice(askingPaise, language) })}
        error={shown('max', maxText)}
        testID="offer-max"
      />
      {result.ok ? (
        <Text
          accessibilityLiveRegion="polite"
          className="text-base font-semibold text-text dark:text-text-dark"
        >
          {t('offer.make.range', {
            min: formatPrice(result.value.minPaise, language),
            max: formatPrice(result.value.maxPaise, language),
          })}
        </Text>
      ) : null}
      <TextField
        label={t('offer.make.message_label')}
        placeholder={t('offer.make.message_placeholder')}
        value={message}
        onChangeText={setMessage}
        multiline
        maxLength={MAX_OFFER_MESSAGE_LENGTH}
        error={shown('message', message)}
        testID="offer-message"
      />
      {showRoundsNote ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('offer.make.rounds_note', { max: settings.maxBuyerProposals })}
        </Text>
      ) : null}
      <Button
        label={submitLabel}
        loading={submitting}
        disabled={submitted && !result.ok}
        onPress={submit}
      />
      <Button label={t('common.cancel')} variant="ghost" onPress={onClose} />
    </SheetFrame>
  );
}
