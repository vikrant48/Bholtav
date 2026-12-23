import { useState } from 'react';
import { Text } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { validateAcceptPrice, validateCounterPrice } from '@/lib/offers/offer-form';
import { formatPrice, rupeesText } from '@/lib/sell/format';
import { SheetFrame } from './sheet-frame';

/**
 * The seller's answer with one price (rendered only while open):
 * - accept: a price inside the buyer's range (starts at the buyer's maximum); accepting reserves the
 *   item for the buyer for `reservationHours`;
 * - counter: a price above the buyer's maximum and at most the asking price.
 */
export function PriceSheet({
  mode,
  buyerMinPaise,
  buyerMaxPaise,
  askingPaise,
  reservationHours,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  mode: 'accept' | 'counter';
  buyerMinPaise: number;
  buyerMaxPaise: number;
  askingPaise: number;
  reservationHours: number;
  submitting: boolean;
  /** Translated error from the API. */
  error: string | null;
  onSubmit: (pricePaise: number) => void;
  onClose: () => void;
}) {
  const { t, translateCode, language } = useI18n();
  const [text, setText] = useState(mode === 'accept' ? rupeesText(buyerMaxPaise) : '');
  const [submitted, setSubmitted] = useState(false);

  const result =
    mode === 'accept'
      ? validateAcceptPrice({ text, minPaise: buyerMinPaise, maxPaise: buyerMaxPaise })
      : validateCounterPrice({ text, buyerMaxPaise, askingPaise });
  const fieldError =
    result.ok || (!submitted && text.trim() === '') ? undefined : translateCode(result.code);

  const submit = () => {
    setSubmitted(true);
    if (result.ok) onSubmit(result.pricePaise);
  };

  const price = result.ok ? formatPrice(result.pricePaise, language) : null;

  return (
    <SheetFrame
      title={mode === 'accept' ? t('offer.accept.title') : t('offer.counter.title_seller')}
      onClose={onClose}
      testID={`offer-${mode}-sheet`}
    >
      {error === null ? null : <Notice message={error} />}
      <TextField
        label={mode === 'accept' ? t('offer.accept.price_label') : t('offer.counter.price_label')}
        prefix="₹"
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        inputMode="numeric"
        hint={
          mode === 'accept'
            ? t('offer.accept.price_hint', {
                min: formatPrice(buyerMinPaise, language),
                max: formatPrice(buyerMaxPaise, language),
              })
            : t('offer.counter.price_hint', {
                min: formatPrice(buyerMaxPaise, language),
                max: formatPrice(askingPaise, language),
              })
        }
        error={fieldError}
        testID="offer-price"
      />
      {mode === 'accept' && price !== null ? (
        <Text accessibilityLiveRegion="polite" className="text-base text-text dark:text-text-dark">
          {t('offer.accept.confirm', { price, hours: reservationHours })}
        </Text>
      ) : null}
      <Button
        label={
          mode === 'accept'
            ? price === null
              ? t('offer.action.accept')
              : t('offer.action.accept_at', { price })
            : t('offer.counter.send')
        }
        loading={submitting}
        disabled={submitted && !result.ok}
        onPress={submit}
      />
      <Button label={t('common.cancel')} variant="ghost" onPress={onClose} />
    </SheetFrame>
  );
}
