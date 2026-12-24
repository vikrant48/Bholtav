import { z } from 'zod';
import { ValidationMessage, typeError } from './messages.js';
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from './profile.js';

/*
 * Categories and their listing attributes (brief §2: the product details "CHANGE by category").
 *
 * Each category stores an `attribute_schema`: the list of extra fields a listing in it has
 * (Mobiles: brand, RAM, storage…; Vehicles: year, km driven, fuel…). A sub-category inherits its
 * parent's fields and adds its own. The same definitions drive the sell form, the buy filters and
 * the server-side check of `listing.details` (listingDetailsSchema), so client and server always
 * apply the same rules.
 */

export const MAX_ATTRIBUTES_PER_CATEGORY = 40;
export const MAX_ATTRIBUTE_OPTIONS = 200;
export const MAX_ATTRIBUTE_TEXT_LENGTH = 500;
/** Used when a text attribute does not set maxLength. */
export const DEFAULT_ATTRIBUTE_TEXT_LENGTH = 100;
const MAX_LABEL_LENGTH = 80;

/** Error codes the category endpoints return (translated by the apps). */
export const CategoryErrorCode = {
  NotFound: 'category.not_found',
  /** Listings go in an active sub-category (a category without active children). */
  NotSelectable: 'category.not_selectable',
} as const;
export type CategoryErrorCode = (typeof CategoryErrorCode)[keyof typeof CategoryErrorCode];

const labelText = z.string().trim().min(1).max(MAX_LABEL_LENGTH);

/**
 * Text in every UI language: `{ en: 'Fuel', hi: 'ईंधन' }`. English is required; a missing language
 * falls back to English, so adding a language never breaks existing data.
 */
export const localizedTextSchema = z
  .strictObject(
    Object.fromEntries(
      SUPPORTED_LANGUAGES.map((language) => [
        language,
        language === DEFAULT_LANGUAGE ? labelText : labelText.optional(),
      ]),
    ) as { en: typeof labelText } & Record<
      Exclude<(typeof SUPPORTED_LANGUAGES)[number], 'en'>,
      z.ZodOptional<typeof labelText>
    >,
  )
  .meta({ id: 'LocalizedText' });
export type LocalizedText = { readonly en: string } & Readonly<
  Partial<Record<(typeof SUPPORTED_LANGUAGES)[number], string>>
>;

/** Attribute keys are camelCase identifiers: they become keys of `listing.details`. */
export const attributeKeySchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);
/** Stored option values: lowercase slugs, stable forever (labels may change, values never). */
export const attributeOptionValueSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
/** URL slug of a category, e.g. `mobile-phones` (unique across all categories). */
export const categorySlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(64);

/**
 * One choice of a select / multiselect field. `deprecated` (Step 20): the option was retired by an
 * admin. Option values are never deleted (listings, saved searches and search filters use them):
 * a deprecated option is hidden from the sell form and refused for NEW values, but listings that
 * already have it keep it (see `ListingDetailsOptions.previous`) and it still has a label.
 */
export const attributeOptionSchema = z
  .strictObject({
    value: attributeOptionValueSchema,
    label: localizedTextSchema,
    deprecated: z.boolean().optional(),
  })
  .meta({ id: 'AttributeOption' });
export type AttributeOption = z.output<typeof attributeOptionSchema>;

/** The options a seller can choose from (not deprecated). */
export function selectableOptions(options: readonly AttributeOption[]): AttributeOption[] {
  return options.filter((option) => option.deprecated !== true);
}

const base = {
  key: attributeKeySchema,
  label: localizedTextSchema,
  /** A listing in this category must have a value. */
  required: z.boolean().default(false),
  /** Buyers can filter by this field (numbers/years as a range, choices as a set). */
  filterable: z.boolean().default(false),
  /** Short help shown under the field. */
  hint: localizedTextSchema.optional(),
};

const numberBounds = { min: z.number().optional(), max: z.number().optional() };

export const ATTRIBUTE_TYPES = [
  'text',
  'number',
  'integer',
  'year',
  'boolean',
  'select',
  'multiselect',
] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

/** One field of a category's attribute schema. */
export const attributeDefinitionSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      ...base,
      type: z.literal('text'),
      /** Free text is searched, not filtered. */
      filterable: z.literal(false).default(false),
      minLength: z.number().int().min(1).max(MAX_ATTRIBUTE_TEXT_LENGTH).optional(),
      maxLength: z.number().int().min(1).max(MAX_ATTRIBUTE_TEXT_LENGTH).optional(),
    }),
    z.strictObject({
      ...base,
      type: z.literal('number'),
      ...numberBounds,
      unit: localizedTextSchema.optional(),
    }),
    z.strictObject({
      ...base,
      type: z.literal('integer'),
      min: z.number().int().optional(),
      max: z.number().int().optional(),
      unit: localizedTextSchema.optional(),
    }),
    /** A calendar year from `min` up to the current year. */
    z.strictObject({ ...base, type: z.literal('year'), min: z.number().int().min(1900) }),
    z.strictObject({ ...base, type: z.literal('boolean') }),
    z.strictObject({
      ...base,
      type: z.literal('select'),
      options: z.array(attributeOptionSchema).min(2).max(MAX_ATTRIBUTE_OPTIONS),
    }),
    z.strictObject({
      ...base,
      type: z.literal('multiselect'),
      options: z.array(attributeOptionSchema).min(2).max(MAX_ATTRIBUTE_OPTIONS),
      minItems: z.number().int().min(1).optional(),
      maxItems: z.number().int().min(1).optional(),
    }),
  ])
  .superRefine((field, context) => {
    const bounds: readonly [number | undefined, number | undefined] | null =
      field.type === 'text'
        ? [field.minLength, field.maxLength]
        : field.type === 'number' || field.type === 'integer'
          ? [field.min, field.max]
          : field.type === 'multiselect'
            ? [field.minItems, field.maxItems]
            : null;
    if (bounds?.[0] !== undefined && bounds[1] !== undefined && bounds[0] > bounds[1]) {
      context.addIssue({ code: 'custom', message: `${field.key}: min is greater than max` });
    }
    if (field.type === 'select' || field.type === 'multiselect') {
      const values = field.options.map((option) => option.value);
      if (new Set(values).size !== values.length) {
        context.addIssue({ code: 'custom', message: `${field.key}: duplicate option values` });
      }
      if (field.type === 'multiselect' && (field.maxItems ?? 0) > values.length) {
        context.addIssue({ code: 'custom', message: `${field.key}: maxItems exceeds the options` });
      }
    }
  })
  .meta({ id: 'AttributeDefinition' });
export type AttributeDefinition = z.output<typeof attributeDefinitionSchema>;
export type AttributeDefinitionInput = z.input<typeof attributeDefinitionSchema>;

/** The `attribute_schema` of one category (its own fields, without inherited ones). */
export const attributeSchemaSchema = z
  .array(attributeDefinitionSchema)
  .max(MAX_ATTRIBUTES_PER_CATEGORY)
  .superRefine((fields, context) => {
    const keys = fields.map((field) => field.key);
    const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
    if (duplicate !== undefined) {
      context.addIssue({ code: 'custom', message: `duplicate attribute key: ${duplicate}` });
    }
  });

/**
 * The fields a listing in a sub-category has: the parent's fields, then the sub-category's own.
 * A sub-category field with the same key as a parent field replaces it in place.
 */
export function mergeAttributeSchemas(
  parent: readonly AttributeDefinition[],
  own: readonly AttributeDefinition[],
): AttributeDefinition[] {
  const ownByKey = new Map(own.map((field) => [field.key, field]));
  const merged = parent.map((field) => ownByKey.get(field.key) ?? field);
  const parentKeys = new Set(parent.map((field) => field.key));
  return [...merged, ...own.filter((field) => !parentKeys.has(field.key))];
}

/** A value of one attribute in `listing.details`. */
export type AttributeValue = string | number | boolean | readonly string[];
export type ListingDetails = Readonly<Record<string, AttributeValue>>;

/** Values of deprecated options a listing may keep: the ones it already had for this field. */
function keptValues(previous: AttributeValue | undefined): Set<string> {
  if (previous === undefined) return new Set();
  const values = Array.isArray(previous) ? previous : [previous];
  return new Set(values.filter((value): value is string => typeof value === 'string'));
}

function fieldSchema(
  field: AttributeDefinition,
  currentYear: number,
  previous: AttributeValue | undefined,
): z.ZodType<AttributeValue> {
  const invalid = typeError(
    ValidationMessage.AttributeRequired,
    ValidationMessage.AttributeInvalid,
  );
  switch (field.type) {
    case 'text': {
      const maxLength = field.maxLength ?? DEFAULT_ATTRIBUTE_TEXT_LENGTH;
      return z
        .string({ error: invalid })
        .trim()
        .min(1, { error: ValidationMessage.AttributeRequired, abort: true })
        .refine((value) => Array.from(value).length >= (field.minLength ?? 1), {
          error: ValidationMessage.AttributeTooShort,
          abort: true,
        })
        .refine((value) => Array.from(value).length <= maxLength, {
          error: ValidationMessage.AttributeTooLong,
        });
    }
    case 'number':
    case 'integer':
    case 'year': {
      let schema = z.number({ error: invalid });
      if (field.type !== 'number') {
        schema = schema.int({ error: ValidationMessage.AttributeInvalid });
      }
      const min = field.min;
      const max = field.type === 'year' ? currentYear : field.max;
      if (min !== undefined)
        schema = schema.min(min, { error: ValidationMessage.AttributeTooSmall });
      if (max !== undefined)
        schema = schema.max(max, { error: ValidationMessage.AttributeTooLarge });
      return schema;
    }
    case 'boolean':
      return z.boolean({ error: invalid });
    case 'select': {
      const kept = keptValues(previous);
      const values = new Set(
        field.options
          .filter((option) => option.deprecated !== true || kept.has(option.value))
          .map((option) => option.value),
      );
      return z
        .string({ error: invalid })
        .refine((value) => values.has(value), { error: ValidationMessage.AttributeNotAnOption });
    }
    case 'multiselect': {
      const kept = keptValues(previous);
      const values = new Set(
        field.options
          .filter((option) => option.deprecated !== true || kept.has(option.value))
          .map((option) => option.value),
      );
      return z
        .array(
          z
            .string({ error: ValidationMessage.AttributeInvalid })
            .refine((value) => values.has(value), {
              error: ValidationMessage.AttributeNotAnOption,
            }),
          { error: invalid },
        )
        .min(field.minItems ?? (field.required ? 1 : 0), {
          error: ValidationMessage.AttributeTooFewChoices,
        })
        .max(field.maxItems ?? field.options.length, {
          error: ValidationMessage.AttributeTooManyChoices,
        })
        .refine((items) => new Set(items).size === items.length, {
          error: ValidationMessage.AttributeInvalid,
        });
    }
  }
}

export interface ListingDetailsOptions {
  /** Clock for the current year (year attributes accept up to the current year). */
  readonly now?: Date;
  /**
   * Every field optional (a draft being filled in). Values that are given are still checked; the
   * listing is checked in full when it is published.
   */
  readonly partial?: boolean;
  /**
   * The listing's details before this change (editing a saved listing): values of deprecated
   * options it already had stay valid. Without it, deprecated options are refused (new values).
   */
  readonly previous?: ListingDetails;
}

/**
 * Builds the schema of `listing.details` for a category's (merged) attribute schema. Used by the
 * sell form and, on the server, before a listing is saved. Fields not in the schema are rejected
 * (each reported at its own path); optional fields may be left out; text is trimmed. Issue messages
 * are `validation.attribute.*` keys.
 */
export function listingDetailsSchema(
  fields: readonly AttributeDefinition[],
  options: ListingDetailsOptions = {},
): z.ZodType<ListingDetails> {
  // Indian Standard Time: a listing on 1 January counts the new year from midnight IST.
  const currentYear = new Date(
    (options.now ?? new Date()).getTime() + 5.5 * 3600_000,
  ).getUTCFullYear();
  const shape: Record<string, z.ZodType<AttributeValue | undefined>> = {};
  for (const field of fields) {
    const schema = fieldSchema(field, currentYear, options.previous?.[field.key]);
    shape[field.key] = field.required && options.partial !== true ? schema : schema.optional();
  }
  // Not `catchall(z.never())`: Zod reports a never-catchall like a strict object, as one
  // `unrecognized_keys` issue at the object itself. A check that always fails is run per key, so
  // each unknown field gets its own issue at its own path.
  return z
    .object(shape, { error: ValidationMessage.Invalid })
    .catchall(
      z.custom<never>(() => false, { error: ValidationMessage.AttributeUnknown }),
    ) as z.ZodType<ListingDetails>;
}

// ── Category API shapes ─────────────────────────────────────────────────────

export const categorySummarySchema = z
  .object({
    id: z.uuid(),
    slug: categorySlugSchema,
    parentId: z.uuid().nullable(),
    name: localizedTextSchema,
    /** Name of the icon the apps draw (from the apps' own icon set). */
    icon: z.string().nullable(),
    sortOrder: z.number().int(),
    /** Listings can be posted here (an active category without active sub-categories). */
    isLeaf: z.boolean(),
  })
  .meta({ id: 'CategorySummary' });
export type CategorySummary = z.output<typeof categorySummarySchema>;

export const categoryTreeNodeSchema = categorySummarySchema
  .extend({ children: z.array(categorySummarySchema) })
  .meta({ id: 'CategoryTreeNode' });
export type CategoryTreeNode = z.output<typeof categoryTreeNodeSchema>;

/** GET /v1/categories: active top-level categories with their active sub-categories, in order. */
export const categoryListSchema = z
  .object({ items: z.array(categoryTreeNodeSchema) })
  .meta({ id: 'CategoryList' });
export type CategoryList = z.output<typeof categoryListSchema>;

/** GET /v1/categories/{idOrSlug}: one category with the fields its listings have. */
export const categoryDetailSchema = categorySummarySchema
  .extend({
    parent: categorySummarySchema.nullable(),
    children: z.array(categorySummarySchema),
    /** Merged with the parent's fields (see mergeAttributeSchemas). */
    attributes: z.array(attributeDefinitionSchema),
  })
  .meta({ id: 'CategoryDetail' });
export type CategoryDetail = z.output<typeof categoryDetailSchema>;

/** Path parameter: a category ID (UUID) or slug. */
export const categoryRefSchema = z.union([z.uuid(), categorySlugSchema], {
  error: ValidationMessage.Invalid,
});

// ── Admin category editor (Step 20) ─────────────────────────────────────────

/** The parts of a category that are locked once it exists. */
export interface CategoryIdentity {
  readonly slug: string;
  readonly parentId: string | null;
  readonly attributeSchema: readonly AttributeDefinition[];
}

/** Kinds of locked changes `checkCategoryChange` reports. */
export const CATEGORY_LOCKED_CHANGES = [
  'slug_changed',
  'parent_changed',
  'field_removed',
  'field_type_changed',
  'option_removed',
] as const;
export type CategoryLockedChangeKind = (typeof CATEGORY_LOCKED_CHANGES)[number];

/** One locked change: the field key (field changes) and the option value (option removals). */
export interface CategoryLockedChange {
  readonly kind: CategoryLockedChangeKind;
  readonly key?: string;
  readonly value?: string;
}

/**
 * The locked changes between a stored category and an edited one (user decision, Step 20): search,
 * saved searches and listings use slugs, field keys, field types and option values, so these never
 * change: a slug or parent cannot change, a field cannot be removed or change its type, and an
 * option cannot be removed (mark it `deprecated` instead). Labels, order, hints, units, required,
 * filterable, min/max and new fields or options are free. Empty list: the change is allowed.
 */
export function checkCategoryChange(
  before: CategoryIdentity,
  after: CategoryIdentity,
): CategoryLockedChange[] {
  const changes: CategoryLockedChange[] = [];
  if (before.slug !== after.slug) changes.push({ kind: 'slug_changed' });
  if (before.parentId !== after.parentId) changes.push({ kind: 'parent_changed' });
  const afterByKey = new Map(after.attributeSchema.map((field) => [field.key, field]));
  for (const field of before.attributeSchema) {
    const next = afterByKey.get(field.key);
    if (next === undefined) {
      changes.push({ kind: 'field_removed', key: field.key });
      continue;
    }
    if (next.type !== field.type) {
      changes.push({ kind: 'field_type_changed', key: field.key });
      continue;
    }
    if (
      (field.type === 'select' || field.type === 'multiselect') &&
      (next.type === 'select' || next.type === 'multiselect')
    ) {
      const kept = new Set(next.options.map((option) => option.value));
      for (const option of field.options) {
        if (!kept.has(option.value)) {
          changes.push({ kind: 'option_removed', key: field.key, value: option.value });
        }
      }
    }
  }
  return changes;
}
