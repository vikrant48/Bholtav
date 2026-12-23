import {
  checkBuyerRange,
  checkSellerAcceptPrice,
  checkSellerCounter,
  findContactDetails,
  type MarketplaceSettings,
  minimumOfferPaise,
  OfferErrorCode,
  offerMessageSchema,
  priceInputRupeesSchema,
} from '@bholtav/validation';

/*
 * Live validation of the offer forms with the shared bargaining rules (the server checks the same
 * rules again). Errors are translation codes (`offer.*`, `validation.*`, `chat.*`).
 */

/** Rupees typed by the user → paise, or the code of what is wrong. */
export function parseRupeesInput(
  text: string,
): { ok: true; paise: number } | { ok: false; code: string } {
  const parsed = priceInputRupeesSchema.safeParse(text);
  if (parsed.success) return { ok: true, paise: parsed.data };
  return { ok: false, code: parsed.error.issues[0]?.message ?? 'validation.invalid' };
}

export interface RangeFormInput {
  minText: string;
  maxText: string;
  message: string;
  /** The listing's current asking price. */
  askingPaise: number;
  settings: MarketplaceSettings;
  /** A deal was accepted in this chat before: contact details are allowed in the note. */
  dealAccepted: boolean;
}

export interface RangeFormErrors {
  min?: string;
  max?: string;
  message?: string;
}

export type RangeFormResult =
  | { ok: true; value: { minPaise: number; maxPaise: number; message?: string } }
  | { ok: false; errors: RangeFormErrors };

/**
 * A buyer proposal (first offer or counter back): both prices whole rupees, `min <= max`,
 * `max <= asking price`, `min >= minimum offer %` (checkBuyerRange), and an optional note of at most
 * 500 characters without contact details before a deal.
 */
export function validateRangeForm(input: RangeFormInput): RangeFormResult {
  const errors: RangeFormErrors = {};
  const min = parseRupeesInput(input.minText);
  const max = parseRupeesInput(input.maxText);
  if (!min.ok) errors.min = min.code;
  if (!max.ok) errors.max = max.code;

  let message: string | undefined;
  if (input.message.trim() !== '') {
    const parsed = offerMessageSchema.safeParse(input.message);
    if (!parsed.success) {
      errors.message = parsed.error.issues[0]?.message ?? 'validation.invalid';
    } else if (!input.dealAccepted && findContactDetails(parsed.data).length > 0) {
      errors.message = OfferErrorCode.ContactDetailsBlocked;
    } else {
      message = parsed.data;
    }
  }

  // Each price against its own limit first, so the buyer sees it while typing the other one.
  if (min.ok && min.paise < minimumOfferPaise(input.askingPaise, input.settings)) {
    errors.min = OfferErrorCode.RangeBelowMinimum;
  }
  if (max.ok && max.paise > input.askingPaise) errors.max = OfferErrorCode.RangeAboveAsking;

  if (min.ok && max.ok) {
    const code = checkBuyerRange({
      minPaise: min.paise,
      maxPaise: max.paise,
      askingPaise: input.askingPaise,
      settings: input.settings,
    });
    if (code === OfferErrorCode.RangeBelowMinimum) errors.min ??= code;
    else if (code !== null) errors.max ??= code;
    if (code === null && errors.message === undefined) {
      return {
        ok: true,
        value: {
          minPaise: min.paise,
          maxPaise: max.paise,
          ...(message === undefined ? {} : { message }),
        },
      };
    }
  }
  return { ok: false, errors };
}

/** A seller counter: one price above the buyer's maximum and at most the asking price. */
export function validateCounterPrice(input: {
  text: string;
  buyerMaxPaise: number;
  askingPaise: number;
}): { ok: true; pricePaise: number } | { ok: false; code: string } {
  const price = parseRupeesInput(input.text);
  if (!price.ok) return price;
  const code = checkSellerCounter({
    pricePaise: price.paise,
    buyerMaxPaise: input.buyerMaxPaise,
    askingPaise: input.askingPaise,
  });
  return code === null ? { ok: true, pricePaise: price.paise } : { ok: false, code };
}

/** The price a seller accepts: inside the buyer's range. */
export function validateAcceptPrice(input: {
  text: string;
  minPaise: number;
  maxPaise: number;
}): { ok: true; pricePaise: number } | { ok: false; code: string } {
  const price = parseRupeesInput(input.text);
  if (!price.ok) return price;
  const code = checkSellerAcceptPrice({
    pricePaise: price.paise,
    minPaise: input.minPaise,
    maxPaise: input.maxPaise,
  });
  return code === null ? { ok: true, pricePaise: price.paise } : { ok: false, code };
}
