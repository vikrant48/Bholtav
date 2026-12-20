import { useId, type InputHTMLAttributes } from 'react';
import styles from './TextField.module.css';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  hint?: string;
  /** Already translated error text. */
  error?: string | null;
  /** Fixed text before the input, e.g. the country code. */
  prefix?: string;
}

/** Labelled input with optional hint and error (announced via aria-describedby). */
export function TextField({
  label,
  hint,
  error,
  prefix,
  className,
  ...inputProps
}: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const hasError = error !== undefined && error !== null && error !== '';
  const describedBy = [hint === undefined ? null : hintId, hasError ? errorId : null]
    .filter((value) => value !== null)
    .join(' ');
  const input = (
    <input
      {...inputProps}
      id={id}
      className={[styles.input, className].filter(Boolean).join(' ')}
      aria-invalid={hasError || undefined}
      aria-describedby={describedBy === '' ? undefined : describedBy}
    />
  );
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {prefix === undefined ? (
        input
      ) : (
        <div className={styles.row}>
          <span className={styles.prefix} aria-hidden="true">
            {prefix}
          </span>
          {input}
        </div>
      )}
      {hint === undefined ? null : (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {hasError ? (
        <p id={errorId} className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
