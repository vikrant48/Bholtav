import {
  checkBuyerRange,
  checkSellerAcceptPrice,
  checkSellerCounter,
  findContactDetails,
  OfferErrorCode,
  offerMessageSchema,
  type ChatMessage,
  type ChatOffer,
  type MarketplaceSettings,
  type NegotiationView,
  type SupportedLanguage,
} from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { formatDate, formatPrice, intlLocale, parseRupeesInput } from '@/lib/sell/format';

/*
 * Offers / bargaining on the website (Step 15): form validation with the shared rule functions
 * (@bholtav/validation bargaining.ts), offer card texts, and keeping cards up to date from the
 * negotiation views the API returns and broadcasts (`offer:updated`). The server checks every rule
 * again under row locks; these checks only give quick feedback.
 */

type Translate = I18nContextValue['t'];

/** A fresh `Idempotency-Key` for one offer action (reused when that same action is retried). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Result of reading one price field. `key` is a message key or an error code to translate. */
export type PriceField = { ok: true; paise: number } | { ok: false; key: string };

/** Reads a rupee amount typed into an offer field (empty = required). */
export function readPrice(text: string): PriceField {
  const parsed = parseRupeesInput(text);
  if (!parsed.ok) return parsed;
  if (parsed.paise === null) return { ok: false, key: 'validation.price.required' };
  return { ok: true, paise: parsed.paise };
}

export interface RangeFormInput {
  readonly minText: string;
  readonly maxText: string;
  readonly message: string;
  readonly askingPaise: number;
  /** Null while the settings load: then the range is checked against `floorPaise` instead. */
  readonly settings: MarketplaceSettings | null;
  /** The lowest minimum from the listing's offer state (`ListingOfferState.minOfferPaise`). */
  readonly floorPaise?: number | null;
  /** A deal was accepted in this chat (contact details allowed). Never true for a first offer. */
  readonly dealAccepted: boolean;
}

export interface RangeFormErrors {
  readonly min: string | null;
  readonly max: string | null;
  readonly message: string | null;
}

export type RangeFormResult =
  | {
      readonly ok: true;
      readonly value: { minPaise: number; maxPaise: number; message?: string };
    }
  | { readonly ok: false; readonly errors: RangeFormErrors };

/**
 * Validates a buyer's range (first offer or counter back): both prices, `min <= max`,
 * `max <= asking price`, `min >= minimum offer` (checkBuyerRange), and the optional note
 * (length, and no contact details before a deal, like chat).
 */
export function validateRangeForm(input: RangeFormInput): RangeFormResult {
  const min = readPrice(input.minText);
  const max = readPrice(input.maxText);
  let minError = min.ok ? null : min.key;
  let maxError = max.ok ? null : max.key;
  if (min.ok && max.ok) {
    const rule =
      input.settings === null
        ? min.paise > max.paise
          ? OfferErrorCode.RangeInvalid
          : max.paise > input.askingPaise
            ? OfferErrorCode.RangeAboveAsking
            : input.floorPaise !== undefined &&
                input.floorPaise !== null &&
                min.paise < input.floorPaise
              ? OfferErrorCode.RangeBelowMinimum
              : null
        : checkBuyerRange({
            minPaise: min.paise,
            maxPaise: max.paise,
            askingPaise: input.askingPaise,
            settings: input.settings,
          });
    if (rule === OfferErrorCode.RangeBelowMinimum) minError = rule;
    else if (rule !== null) maxError = rule;
  }
  let messageError: string | null = null;
  const trimmed = input.message.trim();
  if (trimmed !== '') {
    const parsed = offerMessageSchema.safeParse(trimmed);
    if (!parsed.success) messageError = parsed.error.issues[0]?.message ?? 'validation.invalid';
    else if (!input.dealAccepted && findContactDetails(trimmed).length > 0) {
      messageError = 'chat.contact_blocked';
    }
  }
  if (!min.ok || !max.ok || minError !== null || maxError !== null || messageError !== null) {
    return { ok: false, errors: { min: minError, max: maxError, message: messageError } };
  }
  return {
    ok: true,
    value: {
      minPaise: min.paise,
      maxPaise: max.paise,
      ...(trimmed === '' ? {} : { message: trimmed }),
    },
  };
}

/** What a seller's one-price dialog does. */
export type PriceDialogMode = 'accept' | 'counter';

/**
 * Validates the seller's price: inside the buyer's range to accept (checkSellerAcceptPrice), or
 * above the buyer's maximum and at most the asking price to counter (checkSellerCounter).
 */
export function validateSellerPrice(input: {
  readonly mode: PriceDialogMode;
  readonly text: string;
  readonly minPaise: number;
  readonly maxPaise: number;
  readonly askingPaise: number | null;
}): PriceField {
  const price = readPrice(input.text);
  if (!price.ok) return price;
  const rule =
    input.mode === 'accept'
      ? checkSellerAcceptPrice({
          pricePaise: price.paise,
          minPaise: input.minPaise,
          maxPaise: input.maxPaise,
        })
      : input.askingPaise === null
        ? price.paise <= input.maxPaise
          ? OfferErrorCode.CounterOutOfRange
          : null
        : checkSellerCounter({
            pricePaise: price.paise,
            buyerMaxPaise: input.maxPaise,
            askingPaise: input.askingPaise,
          });
  return rule === null ? price : { ok: false, key: rule };
}

/** `₹30,000 – ₹32,000` (buyer range) or `₹31,000` (seller counter) of a card. */
export function offerCardAmount(
  offer: Pick<ChatOffer, 'kind' | 'minPaise' | 'maxPaise' | 'pricePaise'>,
  language: SupportedLanguage,
  t: Translate,
): string | null {
  if (offer.kind === 'buyer_range' && offer.minPaise !== null && offer.maxPaise !== null) {
    return t('offer.card.buyer_range', {
      min: formatPrice(offer.minPaise, language),
      max: formatPrice(offer.maxPaise, language),
    });
  }
  if (offer.kind === 'seller_counter' && offer.pricePaise !== null) {
    return t('offer.card.seller_counter', { price: formatPrice(offer.pricePaise, language) });
  }
  return null;
}

/** `5 h 20 min`, `12 min`, `less than a minute`: time left until `until` (at least 0). */
export function durationText(untilIso: string, now: number, t: Translate): string {
  const minutes = Math.floor(Math.max(0, Date.parse(untilIso) - now) / 60_000);
  if (minutes < 1) return t('offer.duration.less_than_minute');
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return t('offer.duration.minutes', { minutes: rest });
  return t('offer.duration.hours_minutes', { hours, minutes: rest });
}

/** A moment such as `4:05 pm` (today) or `24 Dec 2026, 4:05 pm`, in the UI language. */
export function momentText(
  iso: string,
  language: SupportedLanguage,
  now: Date = new Date(),
): string {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat(intlLocale(language), {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  return date.toDateString() === now.toDateString()
    ? time
    : `${formatDate(iso, language)}, ${time}`;
}

/**
 * One offer card with the live state of its negotiation (from a `Negotiation` view): status,
 * accepted price, deadline (pending only), backup flag, and the viewer's actions (pending only).
 * Cards of other negotiations, and offers the view does not list, stay as they are.
 */
export function applyNegotiationToOffer(offer: ChatOffer, negotiation: NegotiationView): ChatOffer {
  if (offer.negotiationId !== negotiation.id) return offer;
  const view = negotiation.offers.find((item) => item.id === offer.offerId);
  if (view === undefined) return offer;
  const pending = view.status === 'pending';
  return {
    ...offer,
    round: view.round,
    maxRounds: negotiation.maxProposals,
    status: view.status,
    acceptedPricePaise: view.acceptedPricePaise,
    declinedAutomatically:
      negotiation.role === 'seller' &&
      negotiation.declinedAutomatically &&
      view.status === 'declined',
    negotiationStatus: negotiation.status,
    expiresAt: pending ? (negotiation.expiresAt ?? view.expiresAt) : null,
    isBackup: pending && negotiation.isBackup,
    allowedActions: pending ? negotiation.allowedActions : [],
  };
}

/** The chat's messages with every card of `negotiation` updated (other messages kept as they are). */
export function applyNegotiationToMessages(
  messages: readonly ChatMessage[],
  negotiation: NegotiationView,
): ChatMessage[] {
  return messages.map((message) => {
    if (message.offer === null || message.offer.negotiationId !== negotiation.id) return message;
    const offer = applyNegotiationToOffer(message.offer, negotiation);
    return offer === message.offer ? message : { ...message, offer };
  });
}

/** The negotiation of the newest offer card (the chat's current or latest negotiation). */
export function latestNegotiationId(messages: readonly ChatMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const offer = messages[index]?.offer;
    if (offer !== null && offer !== undefined) return offer.negotiationId;
  }
  return null;
}

/** Keeps the newer of two views of the chat's negotiation (a later one replaces an older one). */
export function newerNegotiation(
  current: NegotiationView | null,
  incoming: NegotiationView,
): NegotiationView {
  if (current === null || current.id === incoming.id) {
    if (current !== null && Date.parse(current.updatedAt) > Date.parse(incoming.updatedAt)) {
      return current;
    }
    return incoming;
  }
  return Date.parse(incoming.createdAt) >= Date.parse(current.createdAt) ? incoming : current;
}

/** The reservation banner of a chat, if any. */
export type ReservationBanner =
  | {
      readonly kind: 'for_you' | 'seller';
      readonly reservationId: string;
      readonly expiresAt: string;
    }
  | { readonly kind: 'backup' };

export function reservationBanner(negotiation: NegotiationView | null): ReservationBanner | null {
  if (negotiation === null) return null;
  const reservation = negotiation.reservation;
  if (
    negotiation.status === 'accepted' &&
    reservation !== null &&
    reservation.status === 'active'
  ) {
    return {
      kind: negotiation.role === 'buyer' ? 'for_you' : 'seller',
      reservationId: reservation.id,
      expiresAt: reservation.expiresAt,
    };
  }
  if (negotiation.isBackup && negotiation.role === 'buyer') return { kind: 'backup' };
  return null;
}

/** Open offers per listing, from the seller's open negotiations (GET /v1/me/negotiations). */
export function countOpenOffersByListing(
  negotiations: readonly Pick<NegotiationView, 'listingId' | 'status'>[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const negotiation of negotiations) {
    if (negotiation.status !== 'awaiting_seller' && negotiation.status !== 'awaiting_buyer')
      continue;
    counts.set(negotiation.listingId, (counts.get(negotiation.listingId) ?? 0) + 1);
  }
  return counts;
}
