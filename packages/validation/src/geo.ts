import { z } from 'zod';
import { type ValidationMessageKey, ValidationMessage, typeError } from './messages.js';

/**
 * A plain decimal number as written in a URL query: optional `-`, digits, optional fraction.
 * No empty string, whitespace, `+`, exponent (`1e3`), hex or leading/trailing dot.
 */
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/** Longer than any useful coordinate (15 decimals is below a nanometre). Bounds untrusted input. */
const MAX_DECIMAL_LENGTH = 32;

/** Latitude in degrees (WGS 84), from -90 to 90. NaN and Infinity are rejected. */
export const latitudeSchema = z
  .number({
    error: typeError(ValidationMessage.LatitudeRequired, ValidationMessage.LatitudeInvalid),
  })
  .min(-90, { error: ValidationMessage.LatitudeOutOfRange })
  .max(90, { error: ValidationMessage.LatitudeOutOfRange });

/** Longitude in degrees (WGS 84), from -180 to 180. NaN and Infinity are rejected. */
export const longitudeSchema = z
  .number({
    error: typeError(ValidationMessage.LongitudeRequired, ValidationMessage.LongitudeInvalid),
  })
  .min(-180, { error: ValidationMessage.LongitudeOutOfRange })
  .max(180, { error: ValidationMessage.LongitudeOutOfRange });

/** A point on the map in a JSON body, e.g. the approximate location of a listing. */
export const coordinatesSchema = z
  .object({ lat: latitudeSchema, lng: longitudeSchema }, { error: ValidationMessage.Invalid })
  .meta({ id: 'Coordinates' });

function decimalQueryParam<T extends z.ZodNumber>(
  numberSchema: T,
  required: ValidationMessageKey,
  invalid: ValidationMessageKey,
) {
  return z
    .string({ error: typeError(required, invalid) })
    .min(1, { error: required, abort: true })
    .max(MAX_DECIMAL_LENGTH, { error: invalid, abort: true })
    .regex(DECIMAL, { error: invalid })
    .transform(Number)
    .pipe(numberSchema);
}

/**
 * A point on the map from URL query parameters (`?lat=28.61&lng=77.20`), where values arrive as
 * strings. Parsed strictly: unlike `z.coerce.number()`, an empty value is rejected instead of
 * becoming 0. In JSON Schema, `input` mode describes the query strings and `output` mode the
 * parsed numbers.
 */
export const coordinatesQuerySchema = z.object(
  {
    lat: decimalQueryParam(
      latitudeSchema,
      ValidationMessage.LatitudeRequired,
      ValidationMessage.LatitudeInvalid,
    ),
    lng: decimalQueryParam(
      longitudeSchema,
      ValidationMessage.LongitudeRequired,
      ValidationMessage.LongitudeInvalid,
    ),
  },
  { error: ValidationMessage.Invalid },
);
