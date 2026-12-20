// Base64url (RFC 4648 §5, no padding) and UTF-8 written with ECMAScript built-ins only, so the same
// code runs in Node, browsers and Hermes without relying on Buffer, btoa/atob or TextDecoder.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const VALUES: ReadonlyMap<string, number> = new Map(
  Array.from(ALPHABET, (char, index) => [char, index] as const),
);

/** Encodes bytes as base64url without padding. */
export function bytesToBase64url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const chunk = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += ALPHABET.charAt((chunk >> 18) & 63) + ALPHABET.charAt((chunk >> 12) & 63);
    if (b1 !== undefined) out += ALPHABET.charAt((chunk >> 6) & 63);
    if (b2 !== undefined) out += ALPHABET.charAt(chunk & 63);
  }
  return out;
}

/**
 * Decodes unpadded base64url to bytes, or returns `null` if the text is not the canonical encoding
 * of some bytes (bad character, impossible length, or non-zero leftover bits). Canonical-only means
 * every byte sequence has exactly one accepted spelling.
 */
export function base64urlToBytes(text: string): number[] | null {
  if (text.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = VALUES.get(char);
    if (value === undefined) return null;
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  if ((buffer & ((1 << bits) - 1)) !== 0) return null;
  return bytes;
}

/** Encodes text as UTF-8 bytes. Lone surrogates throw a URIError (JSON.stringify never emits them). */
export function utf8Encode(text: string): number[] {
  const escaped = encodeURIComponent(text);
  const bytes: number[] = [];
  for (let i = 0; i < escaped.length; i += 1) {
    if (escaped.charAt(i) === '%') {
      bytes.push(Number.parseInt(escaped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(escaped.charCodeAt(i));
    }
  }
  return bytes;
}

/**
 * Decodes UTF-8 bytes to text, or returns `null` for malformed UTF-8 (truncated sequences, overlong
 * forms, surrogates), which `decodeURIComponent` rejects per the ECMAScript spec.
 */
export function utf8Decode(bytes: readonly number[]): string | null {
  let escaped = '';
  for (const byte of bytes) {
    escaped += `%${byte.toString(16).padStart(2, '0')}`;
  }
  try {
    return decodeURIComponent(escaped);
  } catch {
    return null;
  }
}
