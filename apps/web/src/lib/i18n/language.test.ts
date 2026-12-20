import { describe, expect, it } from 'vitest';
import { webCatalogs } from './catalogs';
import { languageCookie, parseAcceptLanguage, pickInitialLanguage } from './language';

describe('parseAcceptLanguage', () => {
  it('orders tags by quality, then position', () => {
    expect(parseAcceptLanguage('en-GB;q=0.8, hi-IN, fr;q=0.9')).toEqual(['hi-IN', 'fr', 'en-GB']);
    expect(parseAcceptLanguage('*;q=0.5, ta;q=0')).toEqual([]);
    expect(parseAcceptLanguage(null)).toEqual([]);
    expect(parseAcceptLanguage('')).toEqual([]);
  });
});

describe('pickInitialLanguage', () => {
  it('prefers the saved cookie', () => {
    expect(pickInitialLanguage('hi', 'en-US')).toEqual({ language: 'hi', saved: true });
  });

  it('falls back to the browser language, then English', () => {
    expect(pickInitialLanguage(undefined, 'hi-IN,en;q=0.8')).toEqual({
      language: 'hi',
      saved: false,
    });
    expect(pickInitialLanguage('xx', 'ta-IN, fr')).toEqual({ language: 'en', saved: false });
    expect(pickInitialLanguage(undefined, null)).toEqual({ language: 'en', saved: false });
  });
});

describe('languageCookie', () => {
  it('is a one-year, Lax, site-wide cookie (Secure on https)', () => {
    expect(languageCookie('hi', false)).toBe(
      'bholtav_lang=hi; Path=/; Max-Age=31536000; SameSite=Lax',
    );
    expect(languageCookie('en', true)).toMatch(/; Secure$/);
  });
});

describe('webCatalogs', () => {
  it('has Hindi text for every website key', () => {
    for (const key of Object.keys(webCatalogs.en)) {
      expect(webCatalogs.hi[key], key).toBeTruthy();
    }
  });
});
