import { useId, type TextareaHTMLAttributes } from 'react';
import fieldStyles from './TextField.module.css';
import styles from './sell/Sell.module.css';

export interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> {
  label: string;
  hint?: string;
  /** Already translated error text. */
  error?: string | null;
  /** Shown under the field, e.g. a character count. */
  counter?: string;
}

/** Labelled multi-line input with optional hint, counter and error (like TextField). */
export function TextArea({ label, hint, error, counter, className, ...props }: TextAreaProps) {
  const id = useId();
  const hasError = error !== undefined && error !== null && error !== '';
  const describedBy = [
    hint === undefined ? null : `${id}-hint`,
    counter === undefined ? null : `${id}-counter`,
    hasError ? `${id}-error` : null,
  ]
    .filter((value) => value !== null)
    .join(' ');
  return (
    <div className={fieldStyles.field}>
      <label className={fieldStyles.label} htmlFor={id}>
        {label}
      </label>
      <textarea
        {...props}
        id={id}
        className={[styles.textarea, className].filter(Boolean).join(' ')}
        aria-invalid={hasError || undefined}
        aria-describedby={describedBy === '' ? undefined : describedBy}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className={fieldStyles.hint}>
          {hint}
        </p>
      )}
      {counter === undefined ? null : (
        <p id={`${id}-counter`} className={fieldStyles.hint}>
          {counter}
        </p>
      )}
      {hasError ? (
        <p id={`${id}-error`} className={fieldStyles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
