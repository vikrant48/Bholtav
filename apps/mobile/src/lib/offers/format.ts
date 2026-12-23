import type { ChatOffer } from '@bholtav/api-client';
import type { OfferAction, SupportedLanguage } from '@bholtav/validation';
import type { I18n } from '@/lib/i18n/i18n-context';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { formatPrice, localeOf } from '@/lib/sell/format';

type T = I18n['t'];

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Time left until a deadline: "5 h 12 min", "12 min" or "less than a minute". */
export function timeLeftText(deadlineIso: string, now: number, t: T): string {
  const left = Math.max(0, Date.parse(deadlineIso) - now);
  if (left < MINUTE_MS) return t('offer.time.under_minute');
  const hours = Math.floor(left / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);
  return hours === 0
    ? t('offer.time.minutes', { minutes })
    : t('offer.time.hours_minutes', { hours, minutes });
}

/** A deadline as a date and time in the UI language ("24 Dec, 10:30 am"). */
export function deadlineText(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** The amount line of an offer card: the buyer's range or the seller's counter price. */
export function offerCardAmount(
  offer: ChatOffer,
  t: T,
  language: SupportedLanguage,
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

/** The status line of an offer card ("Accepted at ₹31,000", "Declined", …). */
export function offerCardStatus(offer: ChatOffer, t: T, language: SupportedLanguage): string {
  if (offer.status === 'accepted' && offer.acceptedPricePaise !== null) {
    return t('offer.card.accepted_at', { price: formatPrice(offer.acceptedPricePaise, language) });
  }
  return t(`chat.offer.status.${offer.status}`);
}

/** The label of an action button on a card, by the viewer's side. */
export function offerActionLabel(action: OfferAction, role: 'buyer' | 'seller'): AppMessageKey {
  switch (action) {
    case 'accept':
      return 'offer.action.accept';
    case 'counter':
      return role === 'buyer' ? 'offer.action.counter_back' : 'offer.action.counter';
    case 'decline':
      return 'offer.action.decline';
    case 'withdraw':
      return 'offer.action.withdraw';
  }
}

/** The order action buttons are shown in (main action first). */
const ACTION_ORDER: readonly OfferAction[] = ['accept', 'counter', 'decline', 'withdraw'];

/**
 * The buttons a card shows: exactly the server's `allowedActions` (in a fixed order), none once
 * the deadline has passed on this device's clock (the server refuses them with `offer.expired`).
 */
export function visibleOfferActions(offer: ChatOffer, now: number): OfferAction[] {
  if (offer.expiresAt !== null && Date.parse(offer.expiresAt) <= now) return [];
  return ACTION_ORDER.filter((action) => offer.allowedActions.includes(action));
}
