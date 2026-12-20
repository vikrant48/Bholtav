import { useState } from 'react';
import { TextField } from '@/components/text-field';

/** Parses typed text: a number, `undefined` for empty text, or null when it is not a number. */
export function parseNumberText(text: string, integer: boolean): number | undefined | null {
  const trimmed = text.trim().replaceAll(',', '');
  if (trimmed === '') return undefined;
  const pattern = integer ? /^-?\d+$/ : /^-?\d+(?:\.\d+)?$/;
  if (!pattern.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * A number input that keeps what the seller types (e.g. "12." while typing) and reports a number,
 * `undefined` (empty) or `null` (not a number: the caller shows `invalidMessage`).
 */
export function NumberField({
  label,
  value,
  onChange,
  integer,
  hint,
  error,
  invalidMessage,
  placeholder,
  editable = true,
  testID,
}: {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | undefined) => void;
  integer: boolean;
  hint?: string | undefined;
  error?: string | undefined;
  invalidMessage: string;
  placeholder?: string | undefined;
  editable?: boolean;
  testID?: string;
}) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value));
  const [invalid, setInvalid] = useState(false);
  // A new value from outside (e.g. details cleared after a category change) replaces the text.
  const [shownValue, setShownValue] = useState(value);
  if (!Object.is(shownValue, value)) {
    setShownValue(value);
    const parsed = parseNumberText(text, integer);
    if (!Object.is(parsed ?? undefined, value ?? undefined)) {
      setText(value === null || value === undefined ? '' : String(value));
      setInvalid(false);
    }
  }

  return (
    <TextField
      label={label}
      value={text}
      keyboardType={integer ? 'number-pad' : 'decimal-pad'}
      inputMode={integer ? 'numeric' : 'decimal'}
      hint={hint}
      error={invalid ? invalidMessage : error}
      placeholder={placeholder}
      editable={editable}
      testID={testID}
      onChangeText={(next) => {
        setText(next);
        const parsed = parseNumberText(next, integer);
        setInvalid(parsed === null);
        if (parsed !== null) {
          setShownValue(parsed);
          onChange(parsed);
        }
      }}
    />
  );
}
