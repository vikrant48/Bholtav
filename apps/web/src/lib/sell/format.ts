import type { CategorySummary, CategoryTreeNode, LocalizedText } from '@bholtav/api-client';
import {
  formatInr,
  paiseToRupees,
  priceInputRupeesSchema,
  type InrLocale,
  type SupportedLanguage,
} from '@bholtav/validation';

/** The Intl locale of a UI language (Indian number grouping and dates). */
export function intlLocale(language: SupportedLanguage): InrLocale {
  return language === 'hi' ? 'hi-IN' : 'en-IN';
}

/** `₹1,25,000` in the UI language. */
export function formatPrice(paise: number, language: SupportedLanguage): string {
  return formatInr(paise, intlLocale(language));
}

/** A date such as `20 Dec 2026`. */
export function formatDate(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(language), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

/** Text in the UI language, or English when there is no translation. */
export function localized(text: LocalizedText, language: SupportedLanguage): string {
  return text[language] ?? text.en;
}

/** A price in paise as the rupees a form field shows (`''` when not set). */
export function rupeesText(paise: number | null): string {
  return paise === null ? '' : String(paiseToRupees(paise));
}

/** Result of reading a price field: paise (null when empty) or the message key of the problem. */
export type RupeesInput = { ok: true; paise: number | null } | { ok: false; key: string };

/** Reads a rupee amount typed by the seller (`25000`, `25,000`, `₹ 25,000`). Empty = not set. */
export function parseRupeesInput(text: string): RupeesInput {
  if (text.trim() === '') return { ok: true, paise: null };
  const parsed = priceInputRupeesSchema.safeParse(text);
  if (parsed.success) return { ok: true, paise: parsed.data };
  return { ok: false, key: parsed.error.issues[0]?.message ?? 'validation.price.invalid' };
}

/** Where a category is in the tree: its top-level category and the category itself. */
export interface CategoryPlace {
  readonly top: CategoryTreeNode;
  readonly category: CategorySummary;
}

export function findCategory(
  tree: readonly CategoryTreeNode[],
  id: string | null,
): CategoryPlace | null {
  if (id === null) return null;
  const wanted = id.toLowerCase();
  for (const top of tree) {
    if (top.id.toLowerCase() === wanted) return { top, category: top };
    const child = top.children.find((item) => item.id.toLowerCase() === wanted);
    if (child !== undefined) return { top, category: child };
  }
  return null;
}

/** `Mobiles › Mobile phones` (or just the name of a top-level category). */
export function categoryLabel(place: CategoryPlace, language: SupportedLanguage): string {
  const top = localized(place.top.name, language);
  return place.category.id === place.top.id
    ? top
    : `${top} › ${localized(place.category.name, language)}`;
}
