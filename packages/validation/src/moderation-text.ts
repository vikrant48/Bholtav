/*
 * Text moderation (Step 19): banned terms in listing titles, descriptions and detail values.
 *
 * Pure functions, shared by the worker (automatic review) and the database seed (the `normalized`
 * column of `banned_terms`). Matching works on whole tokens of the normalized text, so a banned term
 * never matches inside a longer, harmless word (the "Scunthorpe problem"), and it sees through the
 * usual tricks: leetspeak (`g4nja`), stretched letters (`gaaanja`), spaced letters (`g a n j a`),
 * zero-width characters and accents. Devanagari is kept as it is (Hindi terms are listed in
 * Devanagari, Hinglish terms in Latin letters).
 *
 * Matched words and severities are for moderators only: sellers only ever see a category-level
 * reason code (`SELLER_MODERATION_REASONS`).
 */

/** What happens when a term is found: `block` rejects the listing, `review` sends it to a moderator. */
export const BANNED_TERM_SEVERITIES = ['block', 'review'] as const;
export type BannedTermSeverity = (typeof BANNED_TERM_SEVERITIES)[number];

/** Kinds of prohibited content a banned term belongs to (moderators filter by them). */
export const BANNED_TERM_CATEGORIES = [
  'drugs',
  'weapons',
  'adult',
  'counterfeit',
  'wildlife',
  'documents',
  'financial_scam',
  'hate',
  'other',
] as const;
export type BannedTermCategory = (typeof BANNED_TERM_CATEGORIES)[number];

/** Longest banned term (raw and normalized). */
export const MAX_BANNED_TERM_LENGTH = 100;

/** A banned term as the matcher needs it (`term` may be raw or already normalized). */
export interface BannedTermInput {
  readonly id: string;
  readonly term: string;
  readonly severity: BannedTermSeverity;
  readonly category: BannedTermCategory;
}

/** A banned term found in a text. */
export interface BannedTermMatch {
  readonly termId: string;
  readonly severity: BannedTermSeverity;
  readonly category: BannedTermCategory;
}

/** Zero-width and invisible formatting characters (removed). */
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g;
/** Accents (combining marks) of Latin and other scripts; Devanagari signs stay. */
const LATIN_COMBINING_MARKS =
  // The class lists combining marks on purpose: each one is removed on its own.
  // eslint-disable-next-line no-misleading-character-class
  /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/g;
/** Devanagari nukta (ज़ → ज) is dropped; chandrabindu (ँ) is treated as anusvara (ं). */
const DEVANAGARI_NUKTA = /\u093C/g;
const DEVANAGARI_CHANDRABINDU = /\u0901/g;
/** A run of letters, digits and the leet symbols: the unit leetspeak is replaced in. */
const WORD_CHUNK = /[\p{L}\p{N}@$]+/gu;
const LATIN_LETTER = /[a-z]/;
const LEET: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};
const LEET_CHARS = /[013457@$]/g;
/** Anything that is not a letter, digit or combining mark separates tokens. */
const TOKEN_SEPARATOR = /[^\p{L}\p{N}\p{M}]+/u;
/** The same letter 3 or more times in a row (stretched words). */
const STRETCHED = /(\p{L})\1{2,}/gu;
/** Single-letter tokens in a row that are joined into one word (`g a n j a` → `ganja`). */
const MIN_SPELLED_OUT_LETTERS = 3;

function replaceLeetspeak(text: string): string {
  return text.replace(WORD_CHUNK, (chunk) =>
    // Only in words that also have Latin letters: plain numbers ("iPhone 13", "2019") stay.
    LATIN_LETTER.test(chunk) ? chunk.replace(LEET_CHARS, (char) => LEET[char] ?? char) : chunk,
  );
}

function isSingleLetter(token: string): boolean {
  return /^\p{L}$/u.test(token);
}

function joinSpelledOutWords(tokens: readonly string[]): string[] {
  const result: string[] = [];
  let run: string[] = [];
  const flush = (): void => {
    if (run.length >= MIN_SPELLED_OUT_LETTERS) result.push(run.join(''));
    else result.push(...run);
    run = [];
  };
  for (const token of tokens) {
    if (isSingleLetter(token)) {
      run.push(token);
    } else {
      flush();
      result.push(token);
    }
  }
  flush();
  return result;
}

function tokenize(normalized: string): string[] {
  return normalized.split(' ').filter((token) => token.length > 0);
}

/**
 * Normalizes a text for banned-term matching: Unicode NFKC, lower case, invisible characters and
 * accents removed (Devanagari kept; nukta dropped, chandrabindu as anusvara), leetspeak replaced in
 * words with Latin letters (0→o 1→i 3→e 4→a 5→s 7→t @→a $→s), 3+ repeated letters shortened to 2,
 * punctuation turned into single spaces, and runs of 3+ single letters joined (`g a n j a`).
 * Idempotent: normalizing a normalized text changes nothing.
 */
export function normalizeForModeration(text: string): string {
  const cleaned = replaceLeetspeak(
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(INVISIBLE, '')
      .normalize('NFKD')
      .replace(LATIN_COMBINING_MARKS, '')
      .normalize('NFC')
      .replace(DEVANAGARI_NUKTA, '')
      .replace(DEVANAGARI_CHANDRABINDU, '\u0902'),
  ).replace(STRETCHED, '$1$1');
  const tokens = cleaned.split(TOKEN_SEPARATOR).filter((token) => token.length > 0);
  return joinSpelledOutWords(tokens).join(' ');
}

/** The token with every repeated letter shortened to one (`gaanja` → `ganja`). */
function squeeze(token: string): string {
  return token.replace(/(\p{L})\1+/gu, '$1');
}

/** Latin plural endings accepted on the last word of a term (`pistols` for `pistol`). */
const PLURAL_SUFFIXES = ['s', 'es'] as const;
const MIN_PLURAL_STEM_LENGTH = 4;

function tokenMatches(textToken: string, termToken: string, isLast: boolean): boolean {
  if (textToken === termToken) return true;
  // A stretched word: the text has a doubled letter the term does not (`gaanja`, `weeed` → `weed`).
  const squeezedText = squeeze(textToken);
  if (squeezedText !== textToken && squeezedText === squeeze(termToken)) return true;
  if (isLast && termToken.length >= MIN_PLURAL_STEM_LENGTH && LATIN_LETTER.test(termToken)) {
    return PLURAL_SUFFIXES.some((suffix) => textToken === termToken + suffix);
  }
  return false;
}

function containsSequence(tokens: readonly string[], termTokens: readonly string[]): boolean {
  const last = termTokens.length - 1;
  for (let start = 0; start + termTokens.length <= tokens.length; start += 1) {
    let all = true;
    for (let offset = 0; offset <= last; offset += 1) {
      const textToken = tokens[start + offset];
      const termToken = termTokens[offset];
      if (
        textToken === undefined ||
        termToken === undefined ||
        !tokenMatches(textToken, termToken, offset === last)
      ) {
        all = false;
        break;
      }
    }
    if (all) return true;
  }
  return false;
}

/**
 * Finds the banned terms in `text`, on whole-token boundaries (a term never matches inside a longer
 * word; multi-word terms must appear as consecutive words). Each term is reported at most once, in
 * the order of `terms`. Terms that normalize to nothing are ignored.
 */
export function findBannedTerms(
  text: string,
  terms: readonly BannedTermInput[],
): BannedTermMatch[] {
  const tokens = tokenize(normalizeForModeration(text));
  if (tokens.length === 0) return [];
  const matches: BannedTermMatch[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    if (seen.has(term.id)) continue;
    const termTokens = tokenize(normalizeForModeration(term.term));
    if (termTokens.length === 0) continue;
    if (containsSequence(tokens, termTokens)) {
      seen.add(term.id);
      matches.push({ termId: term.id, severity: term.severity, category: term.category });
    }
  }
  return matches;
}
