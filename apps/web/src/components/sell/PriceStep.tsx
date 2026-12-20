'use client';

import type { SellDraftValues } from '@bholtav/validation';
import { useId, useState } from 'react';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { parseRupeesInput, rupeesText } from '@/lib/sell/format';
import styles from './Sell.module.css';

export interface PriceStepProps {
  values: SellDraftValues;
  onEdit: (changes: Partial<SellDraftValues>) => void;
  errors: Readonly<Record<string, string>>;
  readOnly: boolean;
}

/** Step 5: asking price in rupees, "open to offers", optional hidden minimum price. */
export function PriceStep({ values, onEdit, errors, readOnly }: PriceStepProps) {
  const { t, translateCode } = useI18n();
  const id = useId();
  const [priceText, setPriceText] = useState(() => rupeesText(values.pricePaise));
  const [minText, setMinText] = useState(() => rupeesText(values.minPricePaise));
  const [priceError, setPriceError] = useState<string | null>(null);
  const [minError, setMinError] = useState<string | null>(null);

  const serverError = (path: string): string | null => {
    const key = errors[path];
    return key === undefined ? null : translateCode(key);
  };

  return (
    <div className={styles.stack}>
      <TextField
        label={t('sell.price.price_label')}
        placeholder={t('sell.price.price_placeholder')}
        prefix="₹"
        inputMode="numeric"
        autoComplete="off"
        value={priceText}
        readOnly={readOnly}
        required
        error={priceError ?? serverError('pricePaise')}
        onChange={(event) => {
          setPriceText(event.target.value);
          const parsed = parseRupeesInput(event.target.value);
          if (parsed.ok) {
            setPriceError(null);
            onEdit({ pricePaise: parsed.paise });
          } else {
            setPriceError(translateCode(parsed.key));
          }
        }}
      />
      <div className={styles.field}>
        <label className={styles.check}>
          <input
            type="checkbox"
            role="switch"
            checked={values.openToOffers}
            disabled={readOnly}
            aria-describedby={`${id}-offers`}
            onChange={(event) => {
              onEdit({ openToOffers: event.target.checked });
            }}
          />
          <span className={styles.label}>{t('sell.price.open_to_offers')}</span>
        </label>
        <p id={`${id}-offers`} className={styles.small}>
          {t('sell.price.open_to_offers_hint')}
        </p>
      </div>
      <TextField
        label={t('sell.price.min_label')}
        hint={t('sell.price.min_hint')}
        placeholder={t('sell.price.min_placeholder')}
        prefix="₹"
        inputMode="numeric"
        autoComplete="off"
        value={minText}
        readOnly={readOnly}
        error={minError ?? serverError('minPricePaise')}
        onChange={(event) => {
          setMinText(event.target.value);
          const parsed = parseRupeesInput(event.target.value);
          if (parsed.ok) {
            setMinError(null);
            onEdit({ minPricePaise: parsed.paise });
          } else {
            setMinError(translateCode(parsed.key));
          }
        }}
      />
    </div>
  );
}
