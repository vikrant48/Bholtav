import type { AttributeDefinition, LocalizedText } from './categories.js';

/** One row of a product page's specifications table (Step 12). Apps pick the language. */
export interface ListingSpec {
  readonly key: string;
  readonly label: LocalizedText;
  readonly value:
    | { readonly kind: 'text'; readonly text: string }
    /** Choices: the option labels, in the order the category lists them. */
    | { readonly kind: 'options'; readonly labels: readonly LocalizedText[] }
    | { readonly kind: 'number'; readonly value: number; readonly unit?: LocalizedText }
    | { readonly kind: 'boolean'; readonly value: boolean };
}

/**
 * The category details of a listing as display rows, in the category's field order. Fields
 * without a value, and values that do not fit the field (e.g. an option removed since), are left
 * out.
 */
export function listingSpecs(
  fields: readonly AttributeDefinition[],
  details: Readonly<Record<string, unknown>>,
): ListingSpec[] {
  const specs: ListingSpec[] = [];
  for (const field of fields) {
    const raw = details[field.key];
    if (raw === undefined || raw === null) continue;
    switch (field.type) {
      case 'text':
        if (typeof raw === 'string' && raw.trim().length > 0) {
          specs.push({ key: field.key, label: field.label, value: { kind: 'text', text: raw } });
        }
        break;
      case 'number':
      case 'integer':
      case 'year':
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          const unit = field.type === 'year' ? undefined : field.unit;
          specs.push({
            key: field.key,
            label: field.label,
            value: { kind: 'number', value: raw, ...(unit === undefined ? {} : { unit }) },
          });
        }
        break;
      case 'boolean':
        if (typeof raw === 'boolean') {
          specs.push({
            key: field.key,
            label: field.label,
            value: { kind: 'boolean', value: raw },
          });
        }
        break;
      case 'select':
      case 'multiselect': {
        const chosen = new Set(
          (Array.isArray(raw) ? raw : [raw]).filter(
            (value): value is string => typeof value === 'string',
          ),
        );
        const labels = field.options
          .filter((option) => chosen.has(option.value))
          .map((option) => option.label);
        if (labels.length > 0) {
          specs.push({ key: field.key, label: field.label, value: { kind: 'options', labels } });
        }
        break;
      }
    }
  }
  return specs;
}
