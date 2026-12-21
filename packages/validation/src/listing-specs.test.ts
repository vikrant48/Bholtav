import { describe, expect, it } from 'vitest';
import { attributeSchemaSchema } from './categories.js';
import { listingSpecs } from './listing-specs.js';

const label = (en: string) => ({ en, hi: en });
const options = (...values: string[]) => values.map((value) => ({ value, label: label(value) }));

const fields = attributeSchemaSchema.parse([
  { key: 'brand', label: label('Brand'), type: 'select', options: options('apple', 'samsung') },
  { key: 'model', label: label('Model'), type: 'text' },
  { key: 'ramGb', label: label('RAM'), type: 'integer', min: 1, unit: label('GB') },
  { key: 'year', label: label('Year'), type: 'year', min: 2005 },
  { key: 'dualSim', label: label('Dual SIM'), type: 'boolean' },
  {
    key: 'colours',
    label: label('Colours'),
    type: 'multiselect',
    options: options('black', 'white', 'blue'),
  },
]);

describe('listingSpecs', () => {
  it('returns rows in the category field order', () => {
    const specs = listingSpecs(fields, {
      colours: ['blue', 'black'],
      dualSim: false,
      year: 2022,
      ramGb: 8,
      model: 'iPhone 13',
      brand: 'apple',
    });
    expect(specs.map((spec) => spec.key)).toEqual([
      'brand',
      'model',
      'ramGb',
      'year',
      'dualSim',
      'colours',
    ]);
    expect(specs[0]?.value).toEqual({ kind: 'options', labels: [label('apple')] });
    expect(specs[2]?.value).toEqual({ kind: 'number', value: 8, unit: label('GB') });
    expect(specs[3]?.value).toEqual({ kind: 'number', value: 2022 });
    expect(specs[4]?.value).toEqual({ kind: 'boolean', value: false });
    // Option order follows the category, not the stored array.
    expect(specs[5]?.value).toEqual({ kind: 'options', labels: [label('black'), label('blue')] });
  });

  it('skips missing values and values that do not fit the field', () => {
    const specs = listingSpecs(fields, {
      brand: 'nokia',
      model: '   ',
      ramGb: '8',
      dualSim: null,
      unknown: 'x',
    });
    expect(specs).toEqual([]);
  });
});
