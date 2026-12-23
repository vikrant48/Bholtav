/*
 * Contact details in chat messages (Step 14, brief §5 anti-scam): until a deal is accepted, a chat
 * message must not share a phone number, a UPI ID or an email address. Clients run this check
 * before sending (to explain the refusal under the composer) and the API runs it again and refuses
 * the message (`chat.contact_details_blocked`).
 *
 * The check aims at the usual ways people dodge filters while keeping false positives low for the
 * numbers that belong in a chat about an item (prices, years, specs, dates, times):
 *
 * - Indian mobile numbers (10 digits starting with 6-9, optionally `+91` / `91` / `0091` / `0`)
 *   written with spaces, dots, dashes, brackets, commas or single letters between the digits,
 *   in Devanagari (or another Indian script's) digits, or as number words in English, Hindi or
 *   Hinglish ("nine eight seven …", "नौ आठ सात …", "nau aath saat …", "double nine").
 * - Any 10 or more digits written together (other phone numbers, account numbers).
 * - UPI IDs and email addresses (`name@okicici`, `98xxxx@ybl`, `a.b@gmail.com`), also written
 *   with "at" / "(at)" / "at the rate" and "dot" / "(dot)".
 *
 * Not flagged, to keep prices working: prices with a currency sign or unit (₹12,500, 45000 km,
 * 128 GB), comma-grouped amounts (1,20,000), years, dates and times standing alone, and lists of
 * round amounts ("65000 70000"). Known gaps: landline numbers written in separate groups, number
 * words for tens in Hindi ("अट्ठानवे"), addresses written in Devanagari. Two unround 5-digit
 * amounts that together look like a mobile number ("95500 96500") are flagged. Moderation
 * (Step 19) can add more signals.
 *
 * Regular expressions avoid Unicode property escapes so the check runs the same in Hermes (mobile).
 */

/** What kind of contact detail a text contains. */
export const CONTACT_DETAIL_KINDS = ['phone', 'upi', 'email'] as const;
export type ContactDetailKind = (typeof CONTACT_DETAIL_KINDS)[number];

/** Longest text inspected (chat messages are at most 2000 characters; this bounds the work). */
const MAX_INSPECTED_LENGTH = 10_000;

// ── Normalisation ────────────────────────────────────────────────────────

/**
 * Invisible characters used to split a number or address without it showing. The combining marks
 * (U+034F, U+17B4, U+17B5, U+20E3, U+FE0E, U+FE0F) are in a class of their own: each is removed on
 * its own, and next to a base character in the same class they would read as one combined
 * character (no-misleading-character-class).
 */
const INVISIBLE =
  /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]|[\u034f\u17b4\u17b5\u20e3\ufe0e\ufe0f]/g;

/** Code point of the digit zero of each Indian script (Devanagari, Bengali, …, Malayalam). */
const INDIC_DIGIT_ZEROS = [0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66];
const INDIC_DIGITS =
  /[\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef\u0d66-\u0d6f]/g;

function indicDigitsToAscii(text: string): string {
  return text.replace(INDIC_DIGITS, (char) => {
    const code = char.charCodeAt(0);
    const zero = INDIC_DIGIT_ZEROS.find((start) => code >= start && code <= start + 9) ?? code;
    return String(code - zero);
  });
}

/** Lowercase, compatibility forms (fullwidth / circled digits → ASCII), no invisible characters. */
function normalize(text: string): string {
  return indicDigitsToAscii(
    text.slice(0, MAX_INSPECTED_LENGTH).normalize('NFKC').toLowerCase().replace(INVISIBLE, ''),
  );
}

// ── Number words ─────────────────────────────────────────────────────────

/** Single digits as words: English, Hindi (Devanagari) and Hinglish (Latin). */
const DIGIT_WORDS: Readonly<Record<string, string>> = {
  zero: '0',
  oh: '0',
  shunya: '0',
  shoonya: '0',
  sunya: '0',
  ziro: '0',
  शून्य: '0',
  ज़ीरो: '0',
  जीरो: '0',
  one: '1',
  ek: '1',
  एक: '1',
  two: '2',
  do: '2',
  दो: '2',
  three: '3',
  teen: '3',
  तीन: '3',
  four: '4',
  char: '4',
  chaar: '4',
  चार: '4',
  five: '5',
  panch: '5',
  paanch: '5',
  paach: '5',
  पांच: '5',
  पाँच: '5',
  six: '6',
  chhe: '6',
  chhah: '6',
  chah: '6',
  che: '6',
  छह: '6',
  छः: '6',
  छे: '6',
  छ: '6',
  seven: '7',
  saat: '7',
  सात: '7',
  eight: '8',
  aath: '8',
  आठ: '8',
  nine: '9',
  nau: '9',
  नौ: '9',
};

const TEEN_WORDS: Readonly<Record<string, string>> = {
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
};

const TENS_WORDS: Readonly<Record<string, string>> = {
  twenty: '2',
  thirty: '3',
  forty: '4',
  fourty: '4',
  fifty: '5',
  sixty: '6',
  seventy: '7',
  eighty: '8',
  ninety: '9',
};

const ENGLISH_UNITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Word keys in the same normal form as the text they are looked up in. */
function normalizedWordMap(words: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(Object.entries(words).map(([word, value]) => [word.normalize('NFKC'), value]));
}
const DIGIT_WORD_MAP = normalizedWordMap(DIGIT_WORDS);
const TEEN_WORD_MAP = normalizedWordMap(TEEN_WORDS);
const TENS_WORD_MAP = normalizedWordMap(TENS_WORDS);

/** Not part of a word: no Latin letter, digit or Devanagari character (incl. vowel signs) next to it. */
// The Devanagari block comes first: U+0900 is a combining mark, so after "9" it would read as one
// combined character (no-misleading-character-class).
const NOT_IN_WORD_BEFORE = '(?<![\\u0900-\\u097fa-z0-9])';
const NOT_IN_WORD_AFTER = '(?![\\u0900-\\u097fa-z0-9])';

function wordAlternation(words: Iterable<string>): string {
  return [...words].sort((a, b) => b.length - a.length).join('|');
}

const TENS_PATTERN = new RegExp(
  `${NOT_IN_WORD_BEFORE}(${wordAlternation(TENS_WORD_MAP.keys())})(?:[\\s-]*(${ENGLISH_UNITS.join('|')}))?${NOT_IN_WORD_AFTER}`,
  'g',
);
const TEENS_PATTERN = new RegExp(
  `${NOT_IN_WORD_BEFORE}(${wordAlternation(TEEN_WORD_MAP.keys())})${NOT_IN_WORD_AFTER}`,
  'g',
);
const DIGIT_WORDS_PATTERN = new RegExp(
  `${NOT_IN_WORD_BEFORE}(${wordAlternation(DIGIT_WORD_MAP.keys())})${NOT_IN_WORD_AFTER}`,
  'g',
);
/** "double nine" → 99, "triple 0" → 000 (after the words became digits). */
const REPEAT_PATTERN = new RegExp(
  `${NOT_IN_WORD_BEFORE}(double|dabal|dubble|${'डबल'.normalize('NFKC')}|triple|tripple|${'ट्रिपल'.normalize('NFKC')})\\s*(\\d)`,
  'g',
);
/** Letters that stand in for digits between digits: o → 0, i / l → 1. */
const LOOKALIKE_PATTERN = /(?<=\d)[oil]+(?=\d)/g;

function numberWordsToDigits(text: string): string {
  return text
    .replace(TENS_PATTERN, (match: string, tens: string, unit: string | undefined) => {
      const tensDigit = TENS_WORD_MAP.get(tens);
      if (tensDigit === undefined) return match;
      const unitIndex = unit === undefined ? -1 : ENGLISH_UNITS.indexOf(unit);
      return `${tensDigit}${unitIndex < 0 ? '0' : String(unitIndex + 1)}`;
    })
    .replace(TEENS_PATTERN, (word: string) => TEEN_WORD_MAP.get(word) ?? word)
    .replace(DIGIT_WORDS_PATTERN, (word: string) => DIGIT_WORD_MAP.get(word) ?? word)
    .replace(REPEAT_PATTERN, (_match: string, word: string, digit: string) =>
      digit.repeat(word.startsWith('t') || word.startsWith('ट') ? 3 : 2),
    );
}

function lookalikesToDigits(text: string): string {
  return text.replace(LOOKALIKE_PATTERN, (letters) =>
    letters.replace(/o/g, '0').replace(/[il]/g, '1'),
  );
}

// ── Numbers that are not phone numbers ──────────────────────────────────

/** Replaces a masked number: it ends a run of digits (never a separator). */
const BREAK = '§';
/** A price or spec never has this many digits (₹10 crore is 9), so longer ones are never masked. */
const MASKABLE_MAX_DIGITS = 9;

/** An amount after a currency sign, with what follows it (₹12,500 / rs. 9000 / रु 500). */
const CURRENCY_BEFORE = /(?:₹|(?<![a-z])(?:rs\.?|inr|rupees?)|रु\.?|रुपये|रुपए)\s*\d(?:[\d,.\s-]*\d)?/g;
/** A number followed by a unit or an amount word (128 gb, 45000 km, 12k, 2 lakh, 3 saal). */
const UNIT_AFTER =
  /\d+(?:[.,]\d+)?\s*(?:gb|tb|mb|mp|mah|kmpl|kms?|cc|kgs?|gms?|inch(?:es)?|hp|mm|cm|ft|feet|sq\s*ft|sqft|bhk|ghz|hz|watts?|years?|yrs?|months?|days?|hrs?|hours?|mins?|minutes?|am|pm|a\.m\.|p\.m\.|k|lakhs?|lacs?|thousand|hazaa?r|crores?|cr|rs|rupees?|seater|owners?|saal|mahine|mahina|\/-|साल|महीने|दिन|हज़ार|हजार|लाख|करोड़|रुपये|रुपए|किमी|जीबी)(?![a-z])/g;
/** 1,20,000 or 12,500 (Indian or western grouping), not part of a longer comma string. */
const GROUPED_AMOUNT = /(?<![\d,])\d{1,3}(?:,\d{2})*,\d{3}(?![\d,])/g;
/** A date (12/05/2024) or time (10:30) that stands alone (no more digits around it). */
const DATE = /(?<!\d[\s./-]*)\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?![\s./-]*\d)/g;
const TIME = /(?<!\d[\s.:/-]*)\d{1,2}:\d{2}(?![\s.:/-]*\d)/g;
/** A year that stands alone. */
const YEAR = /(?<!\d[\s.,/-]*)(?:19|20)\d{2}(?![\s.,/-]*\d)/g;

function digitCount(text: string): number {
  return text.replace(/\D/g, '').length;
}

function maskNonPhoneNumbers(text: string): string {
  const mask = (match: string): string =>
    digitCount(match) <= MASKABLE_MAX_DIGITS ? BREAK : match;
  return text
    .replace(CURRENCY_BEFORE, mask)
    .replace(UNIT_AFTER, mask)
    .replace(GROUPED_AMOUNT, mask)
    .replace(DATE, mask)
    .replace(TIME, mask)
    .replace(YEAR, mask);
}

// ── Phone numbers ────────────────────────────────────────────────────────

/** What people put between the digits of a number: separators, plus at most one letter. */
const JOINING_GAP = /^[\s.,\-_()[\]{}/\\|:;*~+#'"=।]*(?:[a-z][\s.,\-_()[\]{}/\\|:;*~+#'"=।]*)?$/;
const MAX_GAP_LENGTH = 4;
/** An Indian mobile number with an optional country code or trunk prefix, digits only. */
const MOBILE_DIGITS = /^(?:0091|91|0)?[6-9]\d{9}$/;
/** Any digits written together this long are a contact detail (other phones, accounts). */
const LONG_DIGIT_RUN = 10;
/** Longest digit string worth testing as a mobile number (0091 + 10 digits). */
const MAX_MOBILE_DIGITS = 14;

/** Groups of digits that are joined by separators (one number, possibly obfuscated). */
function digitRuns(text: string): string[][] {
  const runs: string[][] = [];
  let current: string[] = [];
  let previousEnd = -1;
  for (const match of text.matchAll(/\d+/g)) {
    const start = match.index;
    const gap = previousEnd < 0 ? null : text.slice(previousEnd, start);
    if (gap !== null && (gap.length > MAX_GAP_LENGTH || !JOINING_GAP.test(gap))) {
      runs.push(current);
      current = [];
    }
    current.push(match[0]);
    previousEnd = start + match[0].length;
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/** Two or more round amounts in a row ("65000 70000"), not a split phone number. */
function isListOfRoundAmounts(groups: readonly string[]): boolean {
  return groups.length >= 2 && groups.every((group) => group.length >= 3 && group.endsWith('00'));
}

function runHasPhone(groups: readonly string[]): boolean {
  for (let first = 0; first < groups.length; first += 1) {
    const group = groups[first] ?? '';
    if (group.length >= LONG_DIGIT_RUN) return true;
    let digits = '';
    for (let last = first; last < groups.length; last += 1) {
      digits += groups[last] ?? '';
      if (digits.length > MAX_MOBILE_DIGITS) break;
      if (MOBILE_DIGITS.test(digits) && !isListOfRoundAmounts(groups.slice(first, last + 1))) {
        return true;
      }
    }
  }
  return false;
}

function hasPhoneNumber(normalized: string): boolean {
  const words = numberWordsToDigits(normalized);
  // Letters between digits are tried both as separators ("9a8b7…") and as look-alike digits
  // ("98765432i0").
  return [words, lookalikesToDigits(words)].some((text) =>
    digitRuns(maskNonPhoneNumbers(text)).some(runHasPhone),
  );
}

// ── UPI IDs and email addresses ──────────────────────────────────────────

/** UPI handles that mean nothing else (any "<name> at <handle>" is a UPI ID). */
const DISTINCTIVE_UPI_HANDLES = new Set([
  'ybl',
  'ibl',
  'axl',
  'apl',
  'yapl',
  'okicici',
  'okhdfcbank',
  'oksbi',
  'okaxis',
  'okbizaxis',
  'ptyes',
  'ptaxis',
  'pthdfc',
  'ptsbi',
  'axisbank',
  'axisb',
  'hdfcbank',
  'icicibank',
  'sbibank',
  'kotakbank',
  'kmbl',
  'myicici',
  'ikwik',
  'fbl',
  'waaxis',
  'wahdfcbank',
  'wasbi',
  'waicici',
  'abfspay',
  'pingpay',
  'timecosmos',
  'jupiteraxis',
  'superyes',
  'yesg',
  'freecharge',
  'idfcfirst',
  'idfcbank',
  'barodampay',
  'unionbankofindia',
  'aubank',
  'dbs',
  'naviaxis',
  'slc',
  'yesbank',
  'yesbankltd',
  'rapl',
  'ezeepay',
  'mairtel',
]);
/** UPI handles that are also ordinary words or bank names ("I work at icici"). */
const AMBIGUOUS_UPI_HANDLES = new Set([
  'icici',
  'sbi',
  'hdfc',
  'axis',
  'kotak',
  'pnb',
  'boi',
  'cnrb',
  'rbl',
  'indus',
  'federal',
  'citi',
  'hsbc',
  'sc',
  'navi',
  'slice',
  'fam',
  'pockets',
  'unionbank',
  'cub',
  'kvb',
  'paytm',
  'upi',
  'airtel',
  'jio',
]);
const MAIL_PROVIDERS = new Set([
  'gmail',
  'googlemail',
  'yahoo',
  'ymail',
  'rocketmail',
  'outlook',
  'hotmail',
  'msn',
  'rediffmail',
  'rediff',
  'icloud',
  'protonmail',
  'proton',
  'aol',
  'zoho',
  'zohomail',
  'gmx',
  'yandex',
]);
const TOP_LEVEL_DOMAINS = new Set([
  'com',
  'in',
  'net',
  'org',
  'co',
  'io',
  'me',
  'info',
  'biz',
  'edu',
  'gov',
  'ac',
  'ai',
  'app',
  'dev',
  'xyz',
  'online',
  'store',
  'tech',
  'site',
  'uk',
  'us',
]);

/** Spelled-out "@" and "." in brackets: always meant as an address. */
const BRACKETED_AT = /\s*[([{<]\s*(?:at|@)\s*[)\]}>]\s*/g;
const BRACKETED_DOT = /\s*[([{<]\s*(?:dot|\.)\s*[)\]}>]\s*/g;

/** `name@provider` written together (or with a bracketed "at"): any provider counts. */
const TIGHT_ADDRESS =
  /(?<![a-z0-9._-])([a-z0-9][a-z0-9._-]{0,255})@([a-z][a-z0-9-]{0,63}(?:\.[a-z0-9-]+)*)/g;
/**
 * `name at provider`, `name @ provider`, `name at the rate provider`, with an optional
 * ". tld" / " dot tld": only known UPI handles, mail providers or domains count.
 */
const LOOSE_ADDRESS =
  /(?<![a-z0-9._-])([a-z0-9][a-z0-9._-]{0,63})(?:\s*(?:at\s*(?:the|d|da|di)\s*rate|attherate)(?:\s*of)?\s*|\s*@\s*|\s+at\s+)([a-z][a-z0-9-]{0,63})((?:(?:\s*\.\s*|\s+dot\s+)[a-z]{2,10}){0,2})/g;

/**
 * What `handle@provider[.suffix]` is. `loose`: written with words or spaces ("rahul at ybl"), so
 * only known providers and domains count, and bank names only after a handle that cannot be an
 * ordinary word (it has a digit, dot or underscore).
 */
function addressKind(
  handle: string,
  provider: string,
  domainSuffix: readonly string[],
  loose: boolean,
): ContactDetailKind | null {
  const tld = domainSuffix[domainSuffix.length - 1];
  if (tld !== undefined && TOP_LEVEL_DOMAINS.has(tld)) return 'email';
  if (MAIL_PROVIDERS.has(provider)) return 'email';
  if (DISTINCTIVE_UPI_HANDLES.has(provider)) return 'upi';
  if (AMBIGUOUS_UPI_HANDLES.has(provider) && (!loose || /[\d._]/.test(handle))) return 'upi';
  if (!loose && handle.length >= 2 && provider.length >= 2) {
    // Written together: a domain with a dot is an email address, anything else a UPI ID.
    return domainSuffix.length > 0 ? 'email' : 'upi';
  }
  return null;
}

/**
 * Runs a global pattern over `text`. A match `classify` rejects does not consume its text: the
 * search goes on from the next character ("meet at rahul at ybl" still finds "rahul at ybl").
 */
function scan(
  pattern: RegExp,
  text: string,
  classify: (match: RegExpExecArray) => ContactDetailKind | null,
  kinds: Set<ContactDetailKind>,
): void {
  const regex = new RegExp(pattern.source, pattern.flags);
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const kind = classify(match);
    if (kind === null) regex.lastIndex = match.index + 1;
    else kinds.add(kind);
  }
}

function findAddresses(normalized: string): Set<ContactDetailKind> {
  const kinds = new Set<ContactDetailKind>();
  const text = normalized.replace(BRACKETED_AT, '@').replace(BRACKETED_DOT, '.');
  scan(
    TIGHT_ADDRESS,
    text,
    (match) => {
      const [, handle = '', address = ''] = match;
      const [provider = '', ...suffix] = address.split('.');
      return addressKind(handle, provider, suffix, false);
    },
    kinds,
  );
  scan(
    LOOSE_ADDRESS,
    text,
    (match) => {
      const [, handle = '', provider = '', suffixText = ''] = match;
      const suffix = suffixText
        .split(/\s*\.\s*|\s+dot\s+/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      return addressKind(handle, provider, suffix, true);
    },
    kinds,
  );
  return kinds;
}

// ── Public API ───────────────────────────────────────────────────────────

/**
 * The kinds of contact details found in `text` (in the order phone, upi, email), or an empty
 * array. Same result on client and server.
 */
export function findContactDetails(text: string): ContactDetailKind[] {
  if (text.trim().length === 0) return [];
  const normalized = normalize(text);
  const found = findAddresses(normalized);
  if (hasPhoneNumber(normalized)) found.add('phone');
  return CONTACT_DETAIL_KINDS.filter((kind) => found.has(kind));
}

/** True when `text` shares a phone number, UPI ID or email address. */
export function containsContactDetails(text: string): boolean {
  return findContactDetails(text).length > 0;
}
