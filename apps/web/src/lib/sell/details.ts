import type { AttributeDefinition } from '@bholtav/api-client';
import type { AttributeValue, SupportedLanguage } from '@bholtav/validation';
import { intlLocale, localized } from './format';

/** Texts the formatter needs from the UI (already translated). */
export interface DetailTexts {
  readonly yes: string;
  readonly no: string;
}

/**
 * A category field's value as buyers read it: option labels instead of stored values, Yes/No,
 * numbers with Indian grouping and their unit. Null when the value cannot be shown.
 */
export function formatDetailValue(
  field: AttributeDefinition,
  value: AttributeValue,
  language: SupportedLanguage,
  texts: DetailTexts,
): string | null {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean' ? (value ? texts.yes : texts.no) : null;
    case 'select': {
      if (typeof value !== 'string') return null;
      const option = field.options.find((item) => item.value === value);
      return option === undefined ? value : localized(option.label, language);
    }
    case 'multiselect': {
      if (!Array.isArray(value)) return null;
      return (value as readonly string[])
        .map((item) => {
          const option = field.options.find((candidate) => candidate.value === item);
          return option === undefined ? item : localized(option.label, language);
        })
        .join(', ');
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number') return null;
      const number = new Intl.NumberFormat(intlLocale(language)).format(value);
      return field.unit === undefined ? number : `${number} ${localized(field.unit, language)}`;
    }
    case 'year':
      return typeof value === 'number' ? String(value) : null;
    case 'text':
      return typeof value === 'string' ? value : null;
  }
}

/** The filled-in category fields, in the category's order, as label + text pairs. */
export function detailRows(
  fields: readonly AttributeDefinition[],
  details: Readonly<Record<string, AttributeValue>>,
  language: SupportedLanguage,
  texts: DetailTexts,
): { key: string; label: string; value: string }[] {
  const rows: { key: string; label: string; value: string }[] = [];
  for (const field of fields) {
    const value = details[field.key];
    if (value === undefined) continue;
    const text = formatDetailValue(field, value, language, texts);
    if (text !== null && text !== '') {
      rows.push({ key: field.key, label: localized(field.label, language), value: text });
    }
  }
  return rows;
}
