'use client';

import type { AttributeDefinition } from '@bholtav/api-client';
import { ValidationMessage, type AttributeValue } from '@bholtav/validation';
import { useId, useState } from 'react';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { localized } from '@/lib/sell/format';
import styles from './Sell.module.css';

export interface AttributeFieldProps {
  field: AttributeDefinition;
  value: AttributeValue | undefined;
  /** Undefined clears the field. */
  onChange: (value: AttributeValue | undefined) => void;
  /** Message key of the field's error. */
  error: string | null;
  readOnly: boolean;
}

/** Reads a typed number; `''` = cleared, NaN = not a number. */
function parseNumber(text: string, integer: boolean): number | undefined {
  const trimmed = text.trim().replaceAll(',', '');
  if (trimmed === '') return undefined;
  if (integer ? !/^-?\d+$/.test(trimmed) : !/^-?\d+(\.\d+)?$/.test(trimmed)) return Number.NaN;
  return Number(trimmed);
}

/** One field of a category's attribute schema (brand, RAM, year, km driven, …). */
export function AttributeField({ field, value, onChange, error, readOnly }: AttributeFieldProps) {
  const { t, translateCode, language } = useI18n();
  const id = useId();
  const unit = 'unit' in field && field.unit !== undefined ? localized(field.unit, language) : null;
  const label = `${localized(field.label, language)}${unit === null ? '' : ` (${unit})`}${
    field.required ? '' : ` – ${t('sell.details.optional')}`
  }`;
  const hint = field.hint === undefined ? undefined : localized(field.hint, language);
  const [text, setText] = useState(() =>
    typeof value === 'number' || typeof value === 'string' ? String(value) : '',
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const errorText = localError ?? (error === null ? null : translateCode(error));

  switch (field.type) {
    case 'text':
      return (
        <TextField
          label={label}
          hint={hint}
          value={text}
          maxLength={field.maxLength}
          readOnly={readOnly}
          required={field.required}
          error={errorText}
          onChange={(event) => {
            setText(event.target.value);
            onChange(event.target.value === '' ? undefined : event.target.value);
          }}
        />
      );
    case 'number':
    case 'integer':
    case 'year': {
      const integer = field.type !== 'number';
      return (
        <TextField
          label={label}
          hint={hint}
          value={text}
          inputMode={integer ? 'numeric' : 'decimal'}
          autoComplete="off"
          readOnly={readOnly}
          required={field.required}
          error={errorText}
          onChange={(event) => {
            setText(event.target.value);
            const parsed = parseNumber(event.target.value, integer);
            if (parsed !== undefined && Number.isNaN(parsed)) {
              setLocalError(translateCode(ValidationMessage.AttributeInvalid));
              return;
            }
            setLocalError(null);
            onChange(parsed);
          }}
        />
      );
    }
    case 'boolean':
      return (
        <fieldset
          className={styles.field}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        >
          <legend className={styles.label}>{label}</legend>
          <div className={styles.row}>
            {([true, false] as const).map((option) => (
              <label key={String(option)} className={styles.check}>
                <input
                  type="radio"
                  name={id}
                  checked={value === option}
                  disabled={readOnly}
                  onChange={() => {
                    onChange(option);
                  }}
                />
                {option ? t('sell.details.yes') : t('sell.details.no')}
              </label>
            ))}
          </div>
          {hint === undefined ? null : (
            <p id={`${id}-hint`} className={styles.small}>
              {hint}
            </p>
          )}
          {errorText === null ? null : <p className={styles.error}>{errorText}</p>}
        </fieldset>
      );
    case 'select':
      return (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={id}>
            {label}
          </label>
          <select
            id={id}
            className={styles.select}
            value={typeof value === 'string' ? value : ''}
            disabled={readOnly}
            required={field.required}
            aria-invalid={errorText === null ? undefined : true}
            aria-describedby={
              [hint === undefined ? null : `${id}-hint`, errorText === null ? null : `${id}-error`]
                .filter((item) => item !== null)
                .join(' ') || undefined
            }
            onChange={(event) => {
              onChange(event.target.value === '' ? undefined : event.target.value);
            }}
          >
            <option value="">{t('sell.details.select_placeholder')}</option>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {localized(option.label, language)}
              </option>
            ))}
          </select>
          {hint === undefined ? null : (
            <p id={`${id}-hint`} className={styles.small}>
              {hint}
            </p>
          )}
          {errorText === null ? null : (
            <p id={`${id}-error`} className={styles.error}>
              {errorText}
            </p>
          )}
        </div>
      );
    case 'multiselect': {
      const chosen: readonly string[] = Array.isArray(value) ? (value as readonly string[]) : [];
      return (
        <fieldset
          className={styles.field}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        >
          <legend className={styles.label}>{label}</legend>
          <div className={styles.checks}>
            {field.options.map((option) => (
              <label key={option.value} className={styles.check}>
                <input
                  type="checkbox"
                  checked={chosen.includes(option.value)}
                  disabled={readOnly}
                  onChange={(event) => {
                    // Keep the options' order so the saved value is stable.
                    const next = field.options
                      .map((item) => item.value)
                      .filter((item) =>
                        item === option.value ? event.target.checked : chosen.includes(item),
                      );
                    onChange(next.length === 0 ? undefined : next);
                  }}
                />
                {localized(option.label, language)}
              </label>
            ))}
          </div>
          {hint === undefined ? null : (
            <p id={`${id}-hint`} className={styles.small}>
              {hint}
            </p>
          )}
          {errorText === null ? null : <p className={styles.error}>{errorText}</p>}
        </fieldset>
      );
    }
  }
}
