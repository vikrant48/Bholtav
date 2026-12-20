import { describe, expect, it } from 'vitest';
import {
  type AttributeDefinitionInput,
  attributeDefinitionSchema,
  attributeSchemaSchema,
  categoryRefSchema,
  listingDetailsSchema,
  localizedTextSchema,
  mergeAttributeSchemas,
} from './categories.js';
import { ValidationMessage } from './messages.js';

const label = (en: string) => ({ en, hi: en });
const options = (...values: string[]) => values.map((value) => ({ value, label: label(value) }));

const MOBILE_FIELDS: AttributeDefinitionInput[] = [
  {
    key: 'brand',
    label: label('Brand'),
    type: 'select',
    options: options('apple', 'samsung'),
    required: true,
    filterable: true,
  },
  { key: 'model', label: label('Model'), type: 'text', required: true, maxLength: 40 },
  { key: 'ramGb', label: label('RAM'), type: 'integer', min: 1, max: 32, filterable: true },
  { key: 'batteryHealth', label: label('Battery health'), type: 'number', min: 0, max: 100 },
  { key: 'purchaseYear', label: label('Year'), type: 'year', min: 2005 },
  { key: 'dualSim', label: label('Dual SIM'), type: 'boolean' },
  {
    key: 'colours',
    label: label('Colours'),
    type: 'multiselect',
    options: options('black', 'white', 'blue'),
    maxItems: 2,
  },
];
const fields = attributeSchemaSchema.parse(MOBILE_FIELDS);
const now = new Date('2026-12-20T12:00:00Z');
const details = listingDetailsSchema(fields, { now });

function messages(input: unknown): Record<string, string> {
  const result = details.safeParse(input);
  if (result.success) return {};
  return Object.fromEntries(
    result.error.issues.map((issue) => [issue.path.join('.'), issue.message]),
  );
}

describe('attribute definitions', () => {
  it('applies defaults', () => {
    const [brand, model] = fields;
    expect(brand).toMatchObject({ required: true, filterable: true });
    expect(model).toMatchObject({ required: true, filterable: false });
    expect(
      attributeDefinitionSchema.parse({ key: 'x', label: label('X'), type: 'boolean' }),
    ).toMatchObject({
      required: false,
      filterable: false,
    });
  });

  it('rejects bad definitions', () => {
    const bad: unknown[] = [
      { key: 'Brand', label: label('B'), type: 'boolean' }, // not camelCase
      { key: 'x', label: { hi: 'x' }, type: 'boolean' }, // English label missing
      { key: 'x', label: label('X'), type: 'text', filterable: true }, // free text is not filterable
      { key: 'x', label: label('X'), type: 'number', min: 5, max: 1 },
      { key: 'x', label: label('X'), type: 'select', options: options('a') }, // one option
      { key: 'x', label: label('X'), type: 'select', options: options('a', 'a') },
      { key: 'x', label: label('X'), type: 'select', options: options('A b', 'c') }, // bad value
      { key: 'x', label: label('X'), type: 'year', min: 1800 },
      { key: 'x', label: label('X'), type: 'colour' },
      { key: 'x', label: label('X'), type: 'boolean', extra: true },
    ];
    for (const definition of bad) {
      expect(
        attributeDefinitionSchema.safeParse(definition).success,
        JSON.stringify(definition),
      ).toBe(false);
    }
    expect(
      attributeSchemaSchema.safeParse([
        { key: 'x', label: label('X'), type: 'boolean' },
        { key: 'x', label: label('Y'), type: 'boolean' },
      ]).success,
    ).toBe(false);
  });

  it('requires English text and allows other languages to be missing', () => {
    expect(localizedTextSchema.safeParse({ en: 'Fuel' }).success).toBe(true);
    expect(localizedTextSchema.safeParse({ en: ' ' }).success).toBe(false);
    expect(localizedTextSchema.safeParse({ en: 'Fuel', fr: 'Carburant' }).success).toBe(false);
  });
});

describe('mergeAttributeSchemas', () => {
  it('puts parent fields first and lets the sub-category replace them by key', () => {
    const parent = attributeSchemaSchema.parse([
      { key: 'brand', label: label('Brand'), type: 'text' },
      { key: 'year', label: label('Year'), type: 'year', min: 1990 },
    ]);
    const own = attributeSchemaSchema.parse([
      { key: 'year', label: label('Model year'), type: 'year', min: 2000, required: true },
      { key: 'fuel', label: label('Fuel'), type: 'select', options: options('petrol', 'diesel') },
    ]);
    const merged = mergeAttributeSchemas(parent, own);
    expect(merged.map((field) => field.key)).toEqual(['brand', 'year', 'fuel']);
    expect(merged[1]).toMatchObject({ min: 2000, required: true });
  });
});

describe('listingDetailsSchema', () => {
  const valid = {
    brand: 'apple',
    model: '  iPhone 13  ',
    ramGb: 4,
    batteryHealth: 87.5,
    purchaseYear: 2026,
    dualSim: true,
    colours: ['black', 'blue'],
  };

  it('accepts valid details and trims text', () => {
    expect(details.parse(valid)).toEqual({ ...valid, model: 'iPhone 13' });
    expect(details.parse({ brand: 'samsung', model: 'S21' })).toEqual({
      brand: 'samsung',
      model: 'S21',
    });
  });

  it('reports each problem at its field with a message key', () => {
    expect(messages({})).toEqual({
      brand: ValidationMessage.AttributeRequired,
      model: ValidationMessage.AttributeRequired,
    });
    expect(
      messages({
        brand: 'nokia',
        model: '   ',
        ramGb: 2.5,
        batteryHealth: 101,
        purchaseYear: 2027,
        dualSim: 'yes',
        colours: ['black', 'white', 'blue'],
        storage: 64,
      }),
    ).toEqual({
      brand: ValidationMessage.AttributeNotAnOption,
      model: ValidationMessage.AttributeRequired,
      ramGb: ValidationMessage.AttributeInvalid,
      batteryHealth: ValidationMessage.AttributeTooLarge,
      purchaseYear: ValidationMessage.AttributeTooLarge,
      dualSim: ValidationMessage.AttributeInvalid,
      colours: ValidationMessage.AttributeTooManyChoices,
      storage: ValidationMessage.AttributeUnknown,
    });
    expect(messages({ ...valid, model: 'x'.repeat(41), ramGb: 0, purchaseYear: 2004 })).toEqual({
      model: ValidationMessage.AttributeTooLong,
      ramGb: ValidationMessage.AttributeTooSmall,
      purchaseYear: ValidationMessage.AttributeTooSmall,
    });
    expect(messages({ ...valid, colours: ['black', 'black'] })).toEqual({
      colours: ValidationMessage.AttributeInvalid,
    });
    expect(messages({ ...valid, colours: ['red'] })).toEqual({
      'colours.0': ValidationMessage.AttributeNotAnOption,
    });
  });

  it('rejects anything that is not an object', () => {
    for (const input of [null, [], 'x', 1]) {
      expect(details.safeParse(input).error?.issues[0]?.message).toBe(ValidationMessage.Invalid);
    }
  });

  it('counts the year in Indian time', () => {
    const newYearIst = listingDetailsSchema(fields, { now: new Date('2026-12-31T19:00:00Z') });
    expect(newYearIst.safeParse({ ...valid, purchaseYear: 2027 }).success).toBe(true);
  });
});

describe('categoryRefSchema', () => {
  it('accepts an ID or a slug', () => {
    expect(categoryRefSchema.safeParse('0193b3a0-7c1e-7d2a-9f00-123456789abc').success).toBe(true);
    expect(categoryRefSchema.safeParse('mobile-phones').success).toBe(true);
    expect(categoryRefSchema.safeParse('Mobile Phones').success).toBe(false);
    expect(categoryRefSchema.safeParse('../etc').success).toBe(false);
  });
});
