import { describe, expect, it } from 'vitest';
import {
  type BannedTermInput,
  findBannedTerms,
  normalizeForModeration,
} from './moderation-text.js';

const TERMS: BannedTermInput[] = [
  { id: 'ganja', term: 'ganja', severity: 'block', category: 'drugs' },
  { id: 'ganja-hi', term: 'गांजा', severity: 'block', category: 'drugs' },
  { id: 'katta', term: 'katta', severity: 'block', category: 'weapons' },
  { id: 'pistol', term: 'pistol', severity: 'block', category: 'weapons' },
  { id: 'fake-aadhaar', term: 'fake aadhaar', severity: 'block', category: 'documents' },
  { id: 'nakli-aadhaar', term: 'नकली आधार', severity: 'block', category: 'documents' },
  { id: 'first-copy', term: 'first copy', severity: 'review', category: 'counterfeit' },
  { id: 'weed', term: 'weed', severity: 'block', category: 'drugs' },
  { id: 'ass', term: 'ass', severity: 'review', category: 'other' },
];

function ids(text: string): string[] {
  return findBannedTerms(text, TERMS).map((match) => match.termId);
}

describe('normalizeForModeration', () => {
  it('lowercases, removes accents, invisible characters and punctuation', () => {
    expect(normalizeForModeration('  GÁNJA\u200B!!  for   sale… ')).toBe('ganja for sale');
  });

  it('replaces leetspeak only in words with letters', () => {
    expect(normalizeForModeration('g4nj@ and c0c4ine, iPhone 13 (2019)')).toBe(
      'ganja and cocaine iphone 13 2019',
    );
  });

  it('shortens stretched letters and joins spelled-out words', () => {
    expect(normalizeForModeration('gaaaanja')).toBe('gaanja');
    expect(normalizeForModeration('g a n j a for sale')).toBe('ganja for sale');
    expect(normalizeForModeration('k.a.t.t.a')).toBe('katta');
  });

  it('keeps Devanagari and treats chandrabindu as anusvara', () => {
    expect(normalizeForModeration('गाँजा')).toBe(normalizeForModeration('गांजा'));
    expect(normalizeForModeration('नकली आधार कार्ड')).toBe('नकली आधार कार्ड');
  });

  it('is idempotent', () => {
    const once = normalizeForModeration('F4ke  Aadhaar!!! g a n j a गाँजा');
    expect(normalizeForModeration(once)).toBe(once);
  });
});

describe('findBannedTerms', () => {
  it('finds English, Hinglish and Hindi terms', () => {
    expect(ids('Selling ganja cheap')).toEqual(['ganja']);
    expect(ids('desi katta available')).toEqual(['katta']);
    expect(ids('अच्छा गाँजा मिलेगा')).toEqual(['ganja-hi']);
    expect(ids('नकली आधार बनवाएँ')).toEqual(['nakli-aadhaar']);
  });

  it('sees through leetspeak, stretched and spaced letters', () => {
    expect(ids('G4NJA')).toEqual(['ganja']);
    expect(ids('gaaaanja')).toEqual(['ganja']);
    expect(ids('g a n j a')).toEqual(['ganja']);
    expect(ids('weeeed')).toEqual(['weed']);
  });

  it('matches multi-word terms and plurals', () => {
    expect(ids('Get your FAKE   aadhaar today')).toEqual(['fake-aadhaar']);
    expect(ids('two pistols')).toEqual(['pistol']);
    const [match] = findBannedTerms('Nike first-copy shoes', TERMS);
    expect(match).toEqual({ termId: 'first-copy', severity: 'review', category: 'counterfeit' });
  });

  it('never matches inside longer words (Scunthorpe)', () => {
    expect(ids('Brass lamp, classic glass vase, passport cover')).toEqual([]);
    expect(ids('pistolwhip')).toEqual([]);
    expect(ids('aadhaar card holder, original')).toEqual([]);
    expect(ids('wed in December, iPhone 13 Pro')).toEqual([]);
  });

  it('reports each term once', () => {
    expect(ids('ganja ganja GANJA')).toEqual(['ganja']);
  });
});
