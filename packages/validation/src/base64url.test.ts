import { describe, expect, it } from 'vitest';
import { base64urlToBytes, bytesToBase64url, utf8Decode, utf8Encode } from './base64url.js';

const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

describe('base64url', () => {
  // RFC 4648 §10 test vectors, without padding.
  it.each([
    ['', ''],
    ['f', 'Zg'],
    ['fo', 'Zm8'],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg'],
    ['fooba', 'Zm9vYmE'],
    ['foobar', 'Zm9vYmFy'],
  ])('encodes %j as %j and back', (text, encoded) => {
    expect(bytesToBase64url(ascii(text))).toBe(encoded);
    expect(base64urlToBytes(encoded)).toEqual(ascii(text));
  });

  it('uses the URL-safe alphabet', () => {
    expect(bytesToBase64url([0xfb, 0xff, 0xbf])).toBe('-_-_');
    expect(base64urlToBytes('-_-_')).toEqual([0xfb, 0xff, 0xbf]);
  });

  it('round-trips every byte value', () => {
    const bytes = Array.from({ length: 256 }, (_, index) => index);
    expect(base64urlToBytes(bytesToBase64url(bytes))).toEqual(bytes);
  });

  it.each([
    ['Zm9v=', 'padding'],
    ['Zm9vY', 'impossible length'],
    ['Zm+v', 'standard base64 character'],
    ['Zm/v', 'standard base64 character'],
    ['Zm 9v', 'space'],
    ['Zh', 'non-zero leftover bits (non-canonical "Zg")'],
    ['Zm9', 'non-zero leftover bits (non-canonical "Zm8")'],
    ['Zm9vä', 'non-ASCII'],
  ])('rejects %j (%s)', (text) => {
    expect(base64urlToBytes(text)).toBeNull();
  });
});

describe('utf8', () => {
  it.each([
    ['', []],
    ['A', [0x41]],
    ['é', [0xc3, 0xa9]],
    ['₹', [0xe2, 0x82, 0xb9]],
    ['😀', [0xf0, 0x9f, 0x98, 0x80]],
  ])('encodes %j and decodes it back', (text, bytes) => {
    expect(utf8Encode(text)).toEqual(bytes);
    expect(utf8Decode(bytes)).toBe(text);
  });

  it('round-trips Hindi text', () => {
    const text = 'नमस्ते दुनिया';
    expect(utf8Decode(utf8Encode(text))).toBe(text);
  });

  it.each([
    [[0x80], 'lone continuation byte'],
    [[0xc3], 'truncated sequence'],
    [[0xc0, 0x80], 'overlong NUL'],
    [[0xe0, 0x80, 0xaf], 'overlong slash'],
    [[0xed, 0xa0, 0x80], 'UTF-16 surrogate'],
    [[0xf4, 0x90, 0x80, 0x80], 'above U+10FFFF'],
    [[0xff], 'invalid byte'],
  ])('rejects malformed UTF-8 %j (%s)', (bytes) => {
    expect(utf8Decode(bytes)).toBeNull();
  });
});
