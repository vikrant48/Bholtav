import type { AttributeDefinition, AttributeValue } from '@bholtav/validation';
import { DEFAULT_ATTRIBUTE_TEXT_LENGTH } from '@bholtav/validation';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { localized } from '@/lib/sell/format';
import { type ChoiceOption, MultiChoice, SingleChoice } from './choice-group';
import { NumberField } from './number-field';
import { OptionPicker } from './option-picker';

/** Selects with more options than this open a list instead of showing chips. */
const CHIPS_UP_TO = 8;

/**
 * One field of the category's attribute schema (brand, RAM, km driven…), drawn by its type, with
 * its label, hint and unit in the UI language. `undefined` = not filled in.
 */
export function AttributeField({
  field,
  value,
  onChange,
  error,
  disabled = false,
}: {
  field: AttributeDefinition;
  value: AttributeValue | undefined;
  onChange: (value: AttributeValue | undefined) => void;
  error: string | undefined;
  disabled?: boolean;
}) {
  const { t, language } = useI18n();
  const label = localized(field.label, language);
  const hint = field.hint === undefined ? undefined : localized(field.hint, language);
  const note = field.required ? t('sell.details.required') : t('sell.details.optional');

  switch (field.type) {
    case 'text':
      return (
        <TextField
          label={`${label} · ${note}`}
          value={typeof value === 'string' ? value : ''}
          onChangeText={(text) => {
            onChange(text === '' ? undefined : text);
          }}
          maxLength={field.maxLength ?? DEFAULT_ATTRIBUTE_TEXT_LENGTH}
          hint={hint}
          error={error}
          editable={!disabled}
        />
      );
    case 'number':
    case 'integer':
    case 'year': {
      const unit =
        field.type === 'year' || field.unit === undefined
          ? undefined
          : localized(field.unit, language);
      return (
        <NumberField
          label={`${label}${unit === undefined ? '' : ` (${unit})`} · ${note}`}
          value={typeof value === 'number' ? value : undefined}
          onChange={onChange}
          integer={field.type !== 'number'}
          hint={hint}
          error={error}
          invalidMessage={t('validation.attribute.invalid')}
          editable={!disabled}
        />
      );
    }
    case 'boolean': {
      const options: ChoiceOption<'yes' | 'no'>[] = [
        { value: 'yes', label: t('sell.details.yes') },
        { value: 'no', label: t('sell.details.no') },
      ];
      return (
        <SingleChoice
          label={label}
          note={note}
          options={options}
          value={value === true ? 'yes' : value === false ? 'no' : null}
          onChange={(next) => {
            onChange(next === null ? undefined : next === 'yes');
          }}
          allowClear={!field.required}
          error={error ?? hint}
          disabled={disabled}
        />
      );
    }
    case 'select': {
      const options = field.options.map((option) => ({
        value: option.value,
        label: localized(option.label, language),
      }));
      const chosen = typeof value === 'string' ? value : null;
      const onSelect = (next: string | null) => {
        onChange(next ?? undefined);
      };
      return options.length > CHIPS_UP_TO ? (
        <OptionPicker
          label={label}
          note={note}
          options={options}
          value={chosen}
          onChange={onSelect}
          allowClear={!field.required}
          error={error}
          disabled={disabled}
        />
      ) : (
        <SingleChoice
          label={label}
          note={note}
          options={options}
          value={chosen}
          onChange={onSelect}
          allowClear={!field.required}
          error={error}
          disabled={disabled}
        />
      );
    }
    case 'multiselect': {
      const options = field.options.map((option) => ({
        value: option.value,
        label: localized(option.label, language),
      }));
      const chosen = Array.isArray(value) ? (value as readonly string[]) : [];
      return (
        <MultiChoice
          label={label}
          note={note}
          options={options}
          value={chosen}
          onChange={(next) => {
            onChange(next.length === 0 ? undefined : next);
          }}
          error={error}
          disabled={disabled}
        />
      );
    }
  }
}
