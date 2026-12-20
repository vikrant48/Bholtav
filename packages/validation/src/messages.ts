/**
 * Stable message keys used as the `message` of every custom validation issue.
 *
 * Schemas never contain English sentences: the UI is English + Hindi, so each client maps a key to
 * its own translated text (e.g. `t(issue.message)`), and the API returns the same keys in its
 * validation errors. Keys are part of the public contract: never rename one that has shipped, add a
 * new key instead.
 */
export const ValidationMessage = {
  /** The value has the wrong shape entirely (e.g. a request body that is not an object). */
  Invalid: 'validation.invalid',
  /** The value is not one of the allowed options of an enum. */
  EnumInvalid: 'validation.enum.invalid',

  /** No phone number was given (missing, or only whitespace). */
  PhoneRequired: 'validation.phone.required',
  /** Not an Indian mobile number (landline, other country, letters, wrong length, ...). */
  PhoneInvalid: 'validation.phone.invalid',
  /** The raw input is longer than any way of writing an Indian mobile number. */
  PhoneTooLong: 'validation.phone.too_long',

  /** No email address was given (missing, or only whitespace). */
  EmailRequired: 'validation.email.required',
  /** Not a valid email address. */
  EmailInvalid: 'validation.email.invalid',
  /** Longer than the 254 characters an email address can have. */
  EmailTooLong: 'validation.email.too_long',

  /** An amount in paise that is not a number. */
  AmountInvalid: 'validation.amount.invalid',
  /** An amount in paise with a fractional part. */
  AmountNotInteger: 'validation.amount.not_integer',
  /** A negative amount. */
  AmountNegative: 'validation.amount.negative',
  /** An amount too large to be represented exactly. */
  AmountTooHigh: 'validation.amount.too_high',

  /** No price was given (missing, or an empty form field). */
  PriceRequired: 'validation.price.required',
  /** The price is not a number (letters, negative sign, scientific notation, wrong type, ...). */
  PriceInvalid: 'validation.price.invalid',
  /** A price in paise with a fractional part. */
  PriceNotInteger: 'validation.price.not_integer',
  /** The price has paise or a decimal point: prices are whole rupees only. */
  PriceNotWholeRupees: 'validation.price.not_whole_rupees',
  /** Below the minimum price (Rs 1). */
  PriceTooLow: 'validation.price.too_low',
  /** Above the maximum price (Rs 10 crore). */
  PriceTooHigh: 'validation.price.too_high',

  /** No latitude was given. */
  LatitudeRequired: 'validation.latitude.required',
  /** The latitude is not a finite decimal number. */
  LatitudeInvalid: 'validation.latitude.invalid',
  /** The latitude is outside [-90, 90]. */
  LatitudeOutOfRange: 'validation.latitude.out_of_range',
  /** No longitude was given. */
  LongitudeRequired: 'validation.longitude.required',
  /** The longitude is not a finite decimal number. */
  LongitudeInvalid: 'validation.longitude.invalid',
  /** The longitude is outside [-180, 180]. */
  LongitudeOutOfRange: 'validation.longitude.out_of_range',

  /** A pagination cursor that was not issued by the server, or was altered or truncated. */
  CursorInvalid: 'validation.cursor.invalid',
  /** A page size that is not a plain whole number. */
  PageLimitInvalid: 'validation.page_limit.invalid',
  /** A page size outside 1..MAX_PAGE_SIZE. */
  PageLimitOutOfRange: 'validation.page_limit.out_of_range',

  /** No password was given. */
  PasswordRequired: 'validation.password.required',
  /** Shorter than MIN_PASSWORD_LENGTH characters. */
  PasswordTooShort: 'validation.password.too_short',
  /** Longer than MAX_PASSWORD_LENGTH characters. */
  PasswordTooLong: 'validation.password.too_long',
  /** A one-time code that is not exactly OTP_LENGTH digits. */
  OtpCodeInvalid: 'validation.otp_code.invalid',
  /** A device installation ID that is missing, too short/long or has characters other than A–Z, a–z, 0–9, `-`, `_`. */
  InstallationIdInvalid: 'validation.installation_id.invalid',
  /** A token from Google/Apple/the API that is missing or not a plausible token. */
  TokenInvalid: 'validation.token.invalid',

  /** No name was given (missing, or only spaces). */
  DisplayNameRequired: 'validation.display_name.required',
  /** Longer than MAX_DISPLAY_NAME_LENGTH characters. */
  DisplayNameTooLong: 'validation.display_name.too_long',
  /** A locality (area name) longer than MAX_LOCALITY_LENGTH characters. */
  LocalityTooLong: 'validation.locality.too_long',
  /** A language the app does not support. */
  LanguageInvalid: 'validation.language.invalid',
} as const;

/** Any message key a schema in this package can produce. */
export type ValidationMessageKey = (typeof ValidationMessage)[keyof typeof ValidationMessage];

const messageKeys: ReadonlySet<string> = new Set(Object.values(ValidationMessage));

/**
 * Tells whether an issue message is one of our keys, so a client can translate it and fall back to
 * a generic "invalid value" text for anything else (e.g. a built-in Zod message).
 */
export function isValidationMessageKey(message: string): message is ValidationMessageKey {
  return messageKeys.has(message);
}

/**
 * Builds the `error` param of a base schema so a missing value reports `required` and a value of the
 * wrong type reports `invalid`.
 */
export function typeError(
  required: ValidationMessageKey,
  invalid: ValidationMessageKey,
): (issue: { readonly input?: unknown }) => ValidationMessageKey {
  return (issue) => (issue.input === undefined ? required : invalid);
}
