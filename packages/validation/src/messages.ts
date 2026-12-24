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

  /** A category attribute marked required has no value. */
  AttributeRequired: 'validation.attribute.required',
  /** An attribute value of the wrong type (text for a number, a fraction for a whole number, …). */
  AttributeInvalid: 'validation.attribute.invalid',
  /** Text shorter than the attribute's minLength. */
  AttributeTooShort: 'validation.attribute.too_short',
  /** Text longer than the attribute's maxLength. */
  AttributeTooLong: 'validation.attribute.too_long',
  /** A number or year below the attribute's minimum. */
  AttributeTooSmall: 'validation.attribute.too_small',
  /** A number above the maximum, or a year in the future. */
  AttributeTooLarge: 'validation.attribute.too_large',
  /** A choice that is not one of the attribute's options. */
  AttributeNotAnOption: 'validation.attribute.not_an_option',
  /** Fewer choices than the attribute needs. */
  AttributeTooFewChoices: 'validation.attribute.too_few_choices',
  /** More choices than the attribute allows. */
  AttributeTooManyChoices: 'validation.attribute.too_many_choices',
  /** A field that the category does not have. */
  AttributeUnknown: 'validation.attribute.unknown',

  /** A file type that is not allowed for this kind of upload. */
  MediaTypeNotAllowed: 'validation.media.type_not_allowed',
  /** A file larger than the limit for this kind of upload. */
  MediaTooLarge: 'validation.media.too_large',
  /** A photo larger than MAX_IMAGE_BYTES (the message names the limit). */
  MediaPhotoTooLarge: 'validation.media.photo_too_large',
  /** A video larger than MAX_VIDEO_BYTES (the message names the limit). */
  MediaVideoTooLarge: 'validation.media.video_too_large',
  /** A file size that is not a positive whole number of bytes. */
  MediaSizeInvalid: 'validation.media.size_invalid',
  /** A video clip window that is not 5–10 seconds inside the first MAX_SOURCE_VIDEO_SECONDS, or a clip for a photo. */
  MediaClipInvalid: 'validation.media.clip_invalid',

  /** Publishing needs a (sub-)category. */
  ListingCategoryRequired: 'validation.listing.category_required',
  /** Publishing needs a title. */
  ListingTitleRequired: 'validation.listing.title_required',
  /** Title shorter than MIN_LISTING_TITLE_LENGTH. */
  ListingTitleTooShort: 'validation.listing.title_too_short',
  /** Title longer than MAX_LISTING_TITLE_LENGTH. */
  ListingTitleTooLong: 'validation.listing.title_too_long',
  /** Publishing needs a description. */
  ListingDescriptionRequired: 'validation.listing.description_required',
  /** Description shorter than MIN_LISTING_DESCRIPTION_LENGTH. */
  ListingDescriptionTooShort: 'validation.listing.description_too_short',
  /** Description longer than MAX_LISTING_DESCRIPTION_LENGTH. */
  ListingDescriptionTooLong: 'validation.listing.description_too_long',
  /** Publishing needs the item's condition. */
  ListingConditionRequired: 'validation.listing.condition_required',
  /** A purchase year before MIN_PURCHASE_YEAR or in the future. */
  ListingPurchaseYearInvalid: 'validation.listing.purchase_year_invalid',
  /** Reason for selling longer than MAX_REASON_FOR_SELLING_LENGTH. */
  ListingReasonTooLong: 'validation.listing.reason_too_long',
  /** The hidden minimum price is above the asking price. */
  ListingMinPriceAbovePrice: 'validation.listing.min_price_above_price',
  /** Publishing needs the item's location. */
  ListingLocationRequired: 'validation.listing.location_required',
  /** Fewer photos than MIN_LISTING_PHOTOS. */
  ListingPhotosTooFew: 'validation.listing.photos_too_few',
  /** More photos than MAX_LISTING_PHOTOS. */
  ListingPhotosTooMany: 'validation.listing.photos_too_many',
  /** The same photo twice. */
  ListingPhotosDuplicate: 'validation.listing.photos_duplicate',
  /** Publishing needs the 5–10 second video. */
  ListingVideoRequired: 'validation.listing.video_required',
  /** A photo or video that is not yours, of the wrong kind, failed, deleted or used elsewhere. */
  ListingMediaUnavailable: 'validation.listing.media_unavailable',
  /** A photo or video that is still being processed (publishing needs them ready). */
  ListingMediaNotReady: 'validation.listing.media_not_ready',
  /** Too many category details. */
  ListingDetailsInvalid: 'validation.listing.details_invalid',

  /** The search text is longer than MAX_SEARCH_TEXT_LENGTH. */
  SearchTextTooLong: 'validation.search.text_too_long',
  /** A distance radius or "nearest" sort without a position (lat/lng). */
  SearchLocationRequired: 'validation.search.location_required',
  /** The distance radius is not a number from MIN_SEARCH_RADIUS_KM to MAX_SEARCH_RADIUS_KM. */
  SearchRadiusInvalid: 'validation.search.radius_invalid',
  /** The lowest price is above the highest price. */
  SearchPriceRangeInvalid: 'validation.search.price_range_invalid',
  /** Category field filters (`attr.*`) need a category. */
  SearchCategoryRequired: 'validation.search.category_required',
  /** A category field filter that is malformed or not a filterable field of the category. */
  SearchAttributeFilterInvalid: 'validation.search.attribute_filter_invalid',

  /** A saved search without a name (missing, or only spaces). */
  SavedSearchNameRequired: 'validation.saved_search.name_required',
  /** A saved search name longer than SAVED_SEARCH_NAME_MAX characters. */
  SavedSearchNameTooLong: 'validation.saved_search.name_too_long',

  /** A chat text message that is empty (or only whitespace). */
  ChatTextRequired: 'validation.chat.text_required',
  /** A chat text message longer than MAX_MESSAGE_LENGTH characters. */
  ChatTextTooLong: 'validation.chat.text_too_long',

  /** An offer range whose minimum is above its maximum. */
  OfferRangeInvalid: 'validation.offer.range_invalid',
  /** An offer note longer than MAX_OFFER_MESSAGE_LENGTH characters. */
  OfferMessageTooLong: 'validation.offer.message_too_long',

  /** Not an Expo push token (`ExponentPushToken[…]`), or longer than 255 characters. */
  PushTokenInvalid: 'validation.push_token.invalid',
  /** Quiet hours whose start or end is not a minute of the day (0–1439), or start = end. */
  QuietHoursInvalid: 'validation.quiet_hours.invalid',
  /** A time zone that is not a known IANA zone (e.g. `Asia/Kolkata`). */
  TimezoneInvalid: 'validation.timezone.invalid',

  /** A dispute / problem description shorter than MIN_TICKET_DESCRIPTION_LENGTH characters. */
  TicketDescriptionTooShort: 'validation.ticket.description_too_short',
  /** A dispute / problem description longer than MAX_TICKET_DESCRIPTION_LENGTH characters. */
  TicketDescriptionTooLong: 'validation.ticket.description_too_long',
  /** A ticket resolution note that is empty or too long. */
  TicketNoteInvalid: 'validation.ticket.note_invalid',

  /** A review rating that is not a whole number of stars from 1 to 5. */
  ReviewRatingInvalid: 'validation.review.rating_invalid',
  /** A review comment that is only spaces (leave it out instead). */
  ReviewCommentEmpty: 'validation.review.comment_empty',
  /** A review comment longer than MAX_REVIEW_COMMENT_LENGTH characters. */
  ReviewCommentTooLong: 'validation.review.comment_too_long',

  /** A report without exactly one target (a listing or a user), or a reason that does not fit it. */
  ReportTargetInvalid: 'validation.report.target_invalid',
  /** A report description longer than MAX_REPORT_DESCRIPTION_LENGTH characters. */
  ReportDescriptionTooLong: 'validation.report.description_too_long',
  /** A moderator note or reason (suspension, hidden review) that is empty or too long. */
  ModerationNoteInvalid: 'validation.moderation.note_invalid',
  /** A moderator reject / remove action without the reason the seller sees. */
  ModerationSellerReasonRequired: 'validation.moderation.seller_reason_required',

  /** Payout (Secure Pay KYC) form: legal name missing or too long. */
  PayoutLegalNameInvalid: 'validation.payout.legal_name_invalid',
  /** Not a PAN (5 letters, 4 digits, 1 letter). */
  PayoutPanInvalid: 'validation.payout.pan_invalid',
  /** Address line missing or too long. */
  PayoutAddressInvalid: 'validation.payout.address_invalid',
  /** City missing or too long. */
  PayoutCityInvalid: 'validation.payout.city_invalid',
  /** State missing or too long. */
  PayoutStateInvalid: 'validation.payout.state_invalid',
  /** Not a 6-digit PIN code. */
  PayoutPostalCodeInvalid: 'validation.payout.postal_code_invalid',
  /** Not a bank account number (9–18 digits). */
  PayoutBankAccountInvalid: 'validation.payout.bank_account_invalid',
  /** Not an IFSC code (e.g. HDFC0001234). */
  PayoutIfscInvalid: 'validation.payout.ifsc_invalid',
  /** Account holder name missing or too long. */
  PayoutBeneficiaryInvalid: 'validation.payout.beneficiary_invalid',
  /** The Secure Pay terms were not accepted. */
  PayoutTermsRequired: 'validation.payout.terms_required',

  /** Admin panel: a suspension end that is not in the future or more than 365 days ahead. */
  SuspensionUntilInvalid: 'validation.moderation.suspension_until_invalid',
  /** Admin sign-in: not a 6-digit authenticator code or a recovery code. */
  AdminCodeInvalid: 'validation.admin.code_invalid',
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
