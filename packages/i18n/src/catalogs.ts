import type {
  AuthErrorCode,
  BlockErrorCode,
  CategoryErrorCode,
  ChatErrorCode,
  FavoriteErrorCode,
  ListingErrorCode,
  MediaErrorCode,
  ModerationErrorCode,
  NotificationErrorCode,
  OfferErrorCode,
  OrderErrorCode,
  ReportErrorCode,
  ReviewErrorCode,
  SavedSearchErrorCode,
  SearchErrorCode,
  SellerModerationReason,
  SupportedLanguage,
  UserBlockedCode,
  UserProfileErrorCode,
  ValidationMessageKey,
} from '@bholtav/validation';
import { en, type MessageKey } from './en.js';
import { hi } from './hi.js';
import type { Catalog } from './translator.js';

/**
 * Texts shared by the apps, per language. To add a language: add its code to
 * SUPPORTED_LANGUAGES (@bholtav/validation), add a `<code>.ts` like hi.ts, and list it here.
 * Screens need no change.
 */
export const sharedCatalogs: Readonly<Record<SupportedLanguage, Catalog>> = { en, hi };

/** Server codes that the UI must be able to show. A key missing from `en` fails to compile. */
type ServerCode =
  | ValidationMessageKey
  | AuthErrorCode
  | CategoryErrorCode
  | MediaErrorCode
  | ListingErrorCode
  | SearchErrorCode
  | FavoriteErrorCode
  | SavedSearchErrorCode
  | ChatErrorCode
  | OfferErrorCode
  | OrderErrorCode
  | NotificationErrorCode
  | ReviewErrorCode
  | UserProfileErrorCode
  | ReportErrorCode
  | BlockErrorCode
  | UserBlockedCode
  | ModerationErrorCode
  | SellerModerationReason
  | 'profile.not_found';
type MissingServerCodes = Exclude<ServerCode, MessageKey>;
type MustBeEmpty<T extends never> = T;
/** Fails to compile if a server code has no English text. */
export type ServerCodesWithoutText = MustBeEmpty<MissingServerCodes>;
