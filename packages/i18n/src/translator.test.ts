import { describe, expect, it } from 'vitest';
import {
  createTranslator,
  hasMessage,
  isSupportedLanguage,
  matchLanguage,
  mergeCatalogs,
} from './translator.js';

const catalogs = {
  en: { hello: 'Hello, {{name}}', onlyEnglish: 'English only', count: '{{n}} items' },
  hi: { hello: 'नमस्ते, {{name}}' },
};

describe('createTranslator', () => {
  it('translates and fills placeholders', () => {
    expect(createTranslator('hi', catalogs)('hello', { name: 'Asha' })).toBe('नमस्ते, Asha');
    expect(createTranslator('en', catalogs)('count', { n: 3 })).toBe('3 items');
  });

  it('falls back to English, then to the key', () => {
    const t = createTranslator('hi', catalogs);
    expect(t('onlyEnglish')).toBe('English only');
    expect(t('missing.key')).toBe('missing.key');
  });

  it('leaves unknown placeholders alone', () => {
    expect(createTranslator('en', catalogs)('hello')).toBe('Hello, {{name}}');
    expect(createTranslator('en', catalogs)('hello', { other: 'x' })).toBe('Hello, {{name}}');
  });
});

describe('helpers', () => {
  it('merges app catalogs over shared ones', () => {
    const merged = mergeCatalogs(catalogs, { en: { hello: 'Hi {{name}}', extra: 'x' }, hi: {} });
    expect(merged.en).toMatchObject({
      hello: 'Hi {{name}}',
      extra: 'x',
      onlyEnglish: 'English only',
    });
    expect(merged.hi).toEqual({ hello: 'नमस्ते, {{name}}' });
    expect(hasMessage(merged, 'extra')).toBe(true);
    expect(hasMessage(merged, 'toString')).toBe(false);
  });

  it('matches device languages', () => {
    expect(matchLanguage(['hi-IN', 'en-IN'])).toBe('hi');
    expect(matchLanguage(['fr-FR', 'en_GB'])).toBe('en');
    expect(matchLanguage(['ta-IN'])).toBe('en');
    expect(matchLanguage([])).toBe('en');
  });

  it('recognises supported languages', () => {
    expect(isSupportedLanguage('hi')).toBe(true);
    expect(isSupportedLanguage('HI')).toBe(false);
    expect(isSupportedLanguage(undefined)).toBe(false);
  });
});
