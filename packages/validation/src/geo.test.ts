import { describe, expect, it } from 'vitest';
import {
  coordinatesQuerySchema,
  coordinatesSchema,
  latitudeSchema,
  longitudeSchema,
} from './geo.js';
import { ValidationMessage } from './messages.js';

function messages(result: { error?: { issues: { message: string }[] } }): string[] | undefined {
  return result.error?.issues.map((issue) => issue.message);
}

describe('latitudeSchema / longitudeSchema', () => {
  it.each([[-90], [-0], [0], [28.6139], [90]])('latitude accepts %d', (value) => {
    expect(latitudeSchema.parse(value)).toBe(value);
  });

  it.each([[-180], [77.209], [180]])('longitude accepts %d', (value) => {
    expect(longitudeSchema.parse(value)).toBe(value);
  });

  it.each([
    [90.0001, ValidationMessage.LatitudeOutOfRange],
    [-90.0001, ValidationMessage.LatitudeOutOfRange],
    [Number.NaN, ValidationMessage.LatitudeInvalid],
    [Number.POSITIVE_INFINITY, ValidationMessage.LatitudeInvalid],
    [Number.NEGATIVE_INFINITY, ValidationMessage.LatitudeInvalid],
    ['28.61', ValidationMessage.LatitudeInvalid],
    [null, ValidationMessage.LatitudeInvalid],
    [undefined, ValidationMessage.LatitudeRequired],
  ])('latitude rejects %j with %s', (value, message) => {
    expect(messages(latitudeSchema.safeParse(value))).toEqual([message]);
  });

  it.each([
    [180.0001, ValidationMessage.LongitudeOutOfRange],
    [-180.0001, ValidationMessage.LongitudeOutOfRange],
    [Number.NaN, ValidationMessage.LongitudeInvalid],
    [Number.POSITIVE_INFINITY, ValidationMessage.LongitudeInvalid],
    ['77.20', ValidationMessage.LongitudeInvalid],
    [undefined, ValidationMessage.LongitudeRequired],
  ])('longitude rejects %j with %s', (value, message) => {
    expect(messages(longitudeSchema.safeParse(value))).toEqual([message]);
  });
});

describe('coordinatesSchema', () => {
  it('accepts a point and strips unknown keys', () => {
    expect(coordinatesSchema.parse({ lat: 28.61, lng: 77.2, alt: 5 })).toEqual({
      lat: 28.61,
      lng: 77.2,
    });
  });

  it('reports each field with its own key and path', () => {
    const result = coordinatesSchema.safeParse({ lat: 91, lng: undefined });
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['lat'], ValidationMessage.LatitudeOutOfRange],
      [['lng'], ValidationMessage.LongitudeRequired],
    ]);
  });

  it.each([[null], ['28.61,77.20'], [[28.61, 77.2]]])(
    'rejects non-object %j with Invalid',
    (value) => {
      expect(messages(coordinatesSchema.safeParse(value))).toEqual([ValidationMessage.Invalid]);
    },
  );

  it('converts to OpenAPI 3.0 as the Coordinates component', () => {
    const schema = coordinatesSchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' });
    expect(schema).toMatchObject({
      $ref: '#/definitions/Coordinates',
      definitions: {
        Coordinates: {
          type: 'object',
          properties: {
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
          },
          required: ['lat', 'lng'],
        },
      },
    });
  });
});

describe('coordinatesQuerySchema', () => {
  it.each([
    [
      { lat: '28.61', lng: '77.20' },
      { lat: 28.61, lng: 77.2 },
    ],
    [
      { lat: '-33.8688', lng: '151.2093' },
      { lat: -33.8688, lng: 151.2093 },
    ],
    [
      { lat: '0', lng: '-0' },
      { lat: 0, lng: -0 },
    ],
    [
      { lat: '90', lng: '180' },
      { lat: 90, lng: 180 },
    ],
    [
      { lat: '-90.0', lng: '-180.000' },
      { lat: -90, lng: -180 },
    ],
  ])('parses %j', (query, expected) => {
    expect(coordinatesQuerySchema.parse(query)).toEqual(expected);
  });

  it.each([
    ['', ValidationMessage.LatitudeRequired],
    [undefined, ValidationMessage.LatitudeRequired],
    [' ', ValidationMessage.LatitudeInvalid],
    [' 28.61', ValidationMessage.LatitudeInvalid],
    ['28.61 ', ValidationMessage.LatitudeInvalid],
    ['+28.61', ValidationMessage.LatitudeInvalid],
    ['1e1', ValidationMessage.LatitudeInvalid],
    ['0x1A', ValidationMessage.LatitudeInvalid],
    ['.5', ValidationMessage.LatitudeInvalid],
    ['5.', ValidationMessage.LatitudeInvalid],
    ['-', ValidationMessage.LatitudeInvalid],
    ['28,61', ValidationMessage.LatitudeInvalid],
    ['NaN', ValidationMessage.LatitudeInvalid],
    ['Infinity', ValidationMessage.LatitudeInvalid],
    ['1'.repeat(33), ValidationMessage.LatitudeInvalid],
    [28.61, ValidationMessage.LatitudeInvalid],
    [['28.61', '28.62'], ValidationMessage.LatitudeInvalid],
    ['90.0001', ValidationMessage.LatitudeOutOfRange],
    ['-91', ValidationMessage.LatitudeOutOfRange],
  ])('rejects lat=%j with %s', (lat, message) => {
    const result = coordinatesQuerySchema.safeParse({ lat, lng: '77.20' });
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['lat'], message],
    ]);
  });

  it.each([
    ['', ValidationMessage.LongitudeRequired],
    ['abc', ValidationMessage.LongitudeInvalid],
    ['180.0001', ValidationMessage.LongitudeOutOfRange],
  ])('rejects lng=%j with %s', (lng, message) => {
    const result = coordinatesQuerySchema.safeParse({ lat: '28.61', lng });
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['lng'], message],
    ]);
  });

  it('converts to JSON Schema in input mode as two pattern-checked strings', () => {
    const schema = coordinatesQuerySchema['~standard'].jsonSchema.input({ target: 'openapi-3.0' });
    expect(schema).toMatchObject({
      type: 'object',
      properties: { lat: { type: 'string' }, lng: { type: 'string' } },
      required: ['lat', 'lng'],
    });
  });

  it('converts to JSON Schema in output mode as two numbers', () => {
    const schema = coordinatesQuerySchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' });
    expect(schema).toMatchObject({
      type: 'object',
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90 },
        lng: { type: 'number', minimum: -180, maximum: 180 },
      },
      required: ['lat', 'lng'],
    });
  });
});
