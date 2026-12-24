import {
  attributeSchemaSchema,
  CATEGORY_LOCKED_CHANGES,
  checkCategoryChange,
  type AdminCategory,
  type AttributeDefinition,
  type AttributeType,
  type CategoryLockedChange,
  type LocalizedText,
} from '@bholtav/validation';
import { z } from 'zod';

/*
 * The category editor works on plain, string-based drafts (what the inputs hold) and turns them
 * back into an attribute schema validated with the same Zod schema as the API
 * (`attributeSchemaSchema`) plus the locked-change check (`checkCategoryChange`).
 */

export interface LocalizedDraft {
  en: string;
  hi: string;
}

export interface OptionDraft {
  value: string;
  label: LocalizedDraft;
  deprecated: boolean;
  /** Added in this edit (its value can still be typed; it can be removed). */
  isNew: boolean;
}

export interface FieldDraft {
  key: string;
  type: AttributeType;
  label: LocalizedDraft;
  hint: LocalizedDraft;
  unit: LocalizedDraft;
  required: boolean;
  filterable: boolean;
  /** number / integer / year: min, max (year: min only). */
  min: string;
  max: string;
  /** text */
  minLength: string;
  maxLength: string;
  /** multiselect */
  minItems: string;
  maxItems: string;
  options: OptionDraft[];
  /** Added in this edit (key and type can still be chosen; it can be removed). */
  isNew: boolean;
}

export const ATTRIBUTE_TYPE_LABELS: Readonly<Record<AttributeType, string>> = {
  text: 'Text',
  number: 'Number',
  integer: 'Whole number',
  year: 'Year',
  boolean: 'Yes / no',
  select: 'Single choice',
  multiselect: 'Multiple choice',
};

export function localizedDraft(text: LocalizedText | undefined): LocalizedDraft {
  return { en: text?.en ?? '', hi: text?.hi ?? '' };
}

/** `{ en, hi? }`, or undefined when both are empty (optional texts such as hints). */
export function toLocalized(draft: LocalizedDraft): LocalizedText | undefined {
  const en = draft.en.trim();
  const hi = draft.hi.trim();
  if (en === '' && hi === '') return undefined;
  return hi === '' ? { en } : { en, hi };
}

const bound = (value: number | undefined): string => (value === undefined ? '' : String(value));

export function fieldToDraft(field: AttributeDefinition): FieldDraft {
  const draft = emptyField(field.type, false);
  draft.key = field.key;
  draft.label = localizedDraft(field.label);
  draft.hint = localizedDraft(field.hint);
  draft.required = field.required;
  draft.filterable = field.filterable;
  switch (field.type) {
    case 'text':
      draft.minLength = bound(field.minLength);
      draft.maxLength = bound(field.maxLength);
      break;
    case 'number':
    case 'integer':
      draft.min = bound(field.min);
      draft.max = bound(field.max);
      draft.unit = localizedDraft(field.unit);
      break;
    case 'year':
      draft.min = String(field.min);
      break;
    case 'select':
    case 'multiselect':
      draft.options = field.options.map((option) => ({
        value: option.value,
        label: localizedDraft(option.label),
        deprecated: option.deprecated === true,
        isNew: false,
      }));
      if (field.type === 'multiselect') {
        draft.minItems = bound(field.minItems);
        draft.maxItems = bound(field.maxItems);
      }
      break;
    case 'boolean':
      break;
  }
  return draft;
}

export function emptyField(type: AttributeType, isNew = true): FieldDraft {
  const empty = (): LocalizedDraft => ({ en: '', hi: '' });
  return {
    key: '',
    type,
    label: empty(),
    hint: empty(),
    unit: empty(),
    required: false,
    filterable: false,
    min: type === 'year' ? '1950' : '',
    max: '',
    minLength: '',
    maxLength: '',
    minItems: '',
    maxItems: '',
    options: [],
    isNew,
  };
}

export function emptyOption(): OptionDraft {
  return { value: '', label: { en: '', hi: '' }, deprecated: false, isNew: true };
}

/** '' → undefined; anything else a number (NaN makes the schema refuse it). */
function optionalNumber(text: string): number | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : Number(trimmed);
}

/** The draft as the API's attribute definition input (validated by `attributeSchemaSchema`). */
export function draftToInput(draft: FieldDraft): Record<string, unknown> {
  const common: Record<string, unknown> = {
    key: draft.key.trim(),
    type: draft.type,
    label: toLocalized(draft.label) ?? { en: '' },
    required: draft.required,
    filterable: draft.type === 'text' ? false : draft.filterable,
  };
  const hint = toLocalized(draft.hint);
  if (hint !== undefined) common.hint = hint;
  const put = (key: string, value: unknown) => {
    if (value !== undefined) common[key] = value;
  };
  switch (draft.type) {
    case 'text':
      put('minLength', optionalNumber(draft.minLength));
      put('maxLength', optionalNumber(draft.maxLength));
      break;
    case 'number':
    case 'integer':
      put('min', optionalNumber(draft.min));
      put('max', optionalNumber(draft.max));
      put('unit', toLocalized(draft.unit));
      break;
    case 'year':
      common.min = optionalNumber(draft.min);
      break;
    case 'select':
    case 'multiselect':
      common.options = draft.options.map((option) => ({
        value: option.value.trim(),
        label: toLocalized(option.label) ?? { en: '' },
        ...(option.deprecated ? { deprecated: true } : {}),
      }));
      if (draft.type === 'multiselect') {
        put('minItems', optionalNumber(draft.minItems));
        put('maxItems', optionalNumber(draft.maxItems));
      }
      break;
    case 'boolean':
      break;
  }
  return common;
}

export type SchemaCheck =
  | { readonly ok: true; readonly schema: AttributeDefinition[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Validates the drafts with the shared schema (same rules as the API). */
export function buildAttributeSchema(drafts: readonly FieldDraft[]): SchemaCheck {
  const result = attributeSchemaSchema.safeParse(drafts.map(draftToInput));
  if (result.success) return { ok: true, schema: result.data };
  const problems = result.error.issues.map((issue) => {
    const [index, ...rest] = issue.path;
    const field = typeof index === 'number' ? drafts[index] : undefined;
    const where =
      field === undefined
        ? ''
        : `Field "${field.key || `#${String(index)}`}"${rest.length > 0 ? ` (${rest.map(String).join('.')})` : ''}: `;
    return `${where}${issue.message}`;
  });
  return { ok: false, problems: [...new Set(problems)] };
}

/** Plain-English text of a locked change (shown before saving and for API errors). */
export function describeLockedChange(change: CategoryLockedChange): string {
  switch (change.kind) {
    case 'slug_changed':
      return 'The slug cannot change.';
    case 'parent_changed':
      return 'The parent category cannot change.';
    case 'field_removed':
      return `Field "${change.key ?? ''}" cannot be removed (listings and saved searches use it).`;
    case 'field_type_changed':
      return `Field "${change.key ?? ''}" cannot change its type.`;
    case 'option_removed':
      return `Option "${change.value ?? ''}" of "${change.key ?? ''}" cannot be removed: mark it deprecated instead.`;
  }
}

const lockedChangesDetailsSchema = z.object({
  changes: z.array(
    z.object({
      kind: z.enum(CATEGORY_LOCKED_CHANGES),
      key: z.string().optional(),
      value: z.string().optional(),
    }),
  ),
});

/**
 * The locked changes an `admin.category_locked_change` API error lists in `details.changes`
 * (empty when the error carries none).
 */
export function lockedChangesFromDetails(details: unknown): CategoryLockedChange[] {
  const parsed = lockedChangesDetailsSchema.safeParse(details);
  return parsed.success ? parsed.data.changes : [];
}

/** The locked changes the edit would make (empty: allowed). */
export function lockedChanges(
  category: Pick<AdminCategory, 'slug' | 'parentId' | 'attributeSchema'>,
  schema: readonly AttributeDefinition[],
): CategoryLockedChange[] {
  return checkCategoryChange(category, {
    slug: category.slug,
    parentId: category.parentId,
    attributeSchema: schema,
  });
}
