'use client';

import { ITEM_CONDITIONS } from '@bholtav/shared-types';
import type { AttributeDefinition } from '@bholtav/api-client';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  MAX_LISTING_TITLE_LENGTH,
  MAX_REASON_FOR_SELLING_LENGTH,
  ValidationMessage,
  type AttributeValue,
  type SellDraftValues,
} from '@bholtav/validation';
import { useId, useState } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { TextArea } from '@/components/TextArea';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { AttributeField } from './AttributeField';
import styles from './Sell.module.css';

export interface DetailsStepProps {
  values: SellDraftValues;
  onEdit: (changes: Partial<SellDraftValues>) => void;
  /** Message key per field path. */
  errors: Readonly<Record<string, string>>;
  /** The category's fields (null while loading or when they could not be loaded). */
  fields: readonly AttributeDefinition[] | null;
  fieldsError: boolean;
  onRetryFields: () => void;
  /** e.g. "Mobiles › Mobile phones". */
  categoryName: string | null;
  readOnly: boolean;
}

/** Step 2: the common fields and the category's own fields. */
export function DetailsStep({
  values,
  onEdit,
  errors,
  fields,
  fieldsError,
  onRetryFields,
  categoryName,
  readOnly,
}: DetailsStepProps) {
  const { t, translateCode } = useI18n();
  const conditionId = useId();
  const [yearText, setYearText] = useState(() =>
    values.purchaseYear === null ? '' : String(values.purchaseYear),
  );
  const [yearError, setYearError] = useState<string | null>(null);

  const errorOf = (path: string): string | null => {
    const key = errors[path];
    return key === undefined ? null : translateCode(key);
  };

  const setDetail = (key: string, value: AttributeValue | undefined) => {
    const others = Object.entries(values.details).filter(([name]) => name !== key);
    onEdit({
      details: Object.fromEntries(value === undefined ? others : [...others, [key, value]]),
    });
  };

  const title = values.title ?? '';
  const description = values.description ?? '';
  const reason = values.reasonForSelling ?? '';
  const conditionError = errorOf('condition');

  return (
    <div className={styles.stack}>
      <TextField
        label={t('sell.details.title_label')}
        hint={t('sell.details.title_hint')}
        placeholder={t('sell.details.title_placeholder')}
        value={title}
        maxLength={MAX_LISTING_TITLE_LENGTH}
        readOnly={readOnly}
        required
        error={errorOf('title')}
        onChange={(event) => {
          onEdit({ title: event.target.value });
        }}
      />
      <TextArea
        label={t('sell.details.description_label')}
        hint={t('sell.details.description_hint')}
        placeholder={t('sell.details.description_placeholder')}
        counter={t('sell.details.characters', {
          count: description.length,
          max: MAX_LISTING_DESCRIPTION_LENGTH,
        })}
        value={description}
        maxLength={MAX_LISTING_DESCRIPTION_LENGTH}
        rows={6}
        readOnly={readOnly}
        required
        error={errorOf('description')}
        onChange={(event) => {
          onEdit({ description: event.target.value });
        }}
      />
      <fieldset
        className={styles.field}
        aria-describedby={conditionError === null ? undefined : `${conditionId}-error`}
      >
        <legend className={styles.label}>{t('sell.details.condition_label')}</legend>
        <ul
          className={styles.choices}
          role="radiogroup"
          aria-label={t('sell.details.condition_label')}
        >
          {ITEM_CONDITIONS.map((condition) => (
            <li key={condition}>
              <button
                type="button"
                role="radio"
                aria-checked={values.condition === condition}
                className={styles.choice}
                disabled={readOnly}
                onClick={() => {
                  onEdit({ condition });
                }}
              >
                {t(`listing.condition.${condition}`)}
                <span className={styles.choiceHint}>
                  {t(`sell.details.condition_hint.${condition}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {conditionError === null ? null : (
          <p id={`${conditionId}-error`} className={styles.error}>
            {conditionError}
          </p>
        )}
      </fieldset>
      <TextField
        label={`${t('sell.details.purchase_year_label')} – ${t('sell.details.optional')}`}
        placeholder={t('sell.details.purchase_year_placeholder')}
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={yearText}
        readOnly={readOnly}
        error={yearError ?? errorOf('purchaseYear')}
        onChange={(event) => {
          const text = event.target.value.trim();
          setYearText(event.target.value);
          if (text === '') {
            setYearError(null);
            onEdit({ purchaseYear: null });
          } else if (/^\d{4}$/.test(text)) {
            setYearError(null);
            onEdit({ purchaseYear: Number(text) });
          } else {
            setYearError(translateCode(ValidationMessage.ListingPurchaseYearInvalid));
          }
        }}
      />
      <TextArea
        label={`${t('sell.details.reason_label')} – ${t('sell.details.optional')}`}
        placeholder={t('sell.details.reason_placeholder')}
        counter={t('sell.details.characters', {
          count: reason.length,
          max: MAX_REASON_FOR_SELLING_LENGTH,
        })}
        rows={2}
        value={reason}
        maxLength={MAX_REASON_FOR_SELLING_LENGTH}
        readOnly={readOnly}
        error={errorOf('reasonForSelling')}
        onChange={(event) => {
          onEdit({ reasonForSelling: event.target.value });
        }}
      />

      {categoryName === null ? null : (
        <h3 className={styles.sectionTitle}>
          {t('sell.details.category_fields_title', { category: categoryName })}
        </h3>
      )}
      {fieldsError ? (
        <div className={styles.stack}>
          <Notice tone="error">{t('sell.details.fields_load_failed')}</Notice>
          <Button variant="secondary" onClick={onRetryFields}>
            {t('common.retry')}
          </Button>
        </div>
      ) : fields === null ? (
        <p role="status">{t('common.loading')}</p>
      ) : (
        fields.map((field) => (
          <AttributeField
            key={field.key}
            field={field}
            value={values.details[field.key]}
            readOnly={readOnly}
            error={errors[`details.${field.key}`] ?? null}
            onChange={(value) => {
              setDetail(field.key, value);
            }}
          />
        ))
      )}
    </div>
  );
}
