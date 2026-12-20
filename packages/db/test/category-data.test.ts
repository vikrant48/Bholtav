import {
  attributeSchemaSchema,
  mergeAttributeSchemas,
  SUPPORTED_LANGUAGES,
} from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { CATEGORY_TREE, type SeedSubCategory } from '../src/category-data.js';

const allCategories: SeedSubCategory[] = CATEGORY_TREE.flatMap((category) => [
  category,
  ...category.children,
]);
const bySlug = new Map(allCategories.map((category) => [category.slug, category]));

/** Every `{ en, … }` text object anywhere inside a value. */
function localizedTexts(value: unknown, path: string, found: [string, Record<string, unknown>][]) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      localizedTexts(item, `${path}[${String(index)}]`, found);
    });
  } else if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.en === 'string') found.push([path, record]);
    else
      for (const [key, item] of Object.entries(record))
        localizedTexts(item, `${path}.${key}`, found);
  }
  return found;
}

/** Keys of the merged fields of a sub-category. */
function keysOf(parentSlug: string, slug: string): string[] {
  const parent = bySlug.get(parentSlug);
  const child = bySlug.get(slug);
  if (parent === undefined || child === undefined) throw new Error(`missing ${slug}`);
  return mergeAttributeSchemas(
    attributeSchemaSchema.parse(parent.attributes),
    attributeSchemaSchema.parse(child.attributes),
  ).map((field) => field.key);
}

describe('CATEGORY_TREE', () => {
  it('has the categories from the brief, each with sub-categories', () => {
    expect(CATEGORY_TREE.map((category) => category.slug)).toEqual([
      'mobiles',
      'vehicles',
      'electronics-appliances',
      'furniture',
      'fashion',
      'books-sports-hobbies',
      'kids-baby',
    ]);
    for (const category of CATEGORY_TREE) expect(category.children.length).toBeGreaterThan(1);
  });

  it('uses unique, well-formed slugs', () => {
    const slugs = allCategories.map((category) => category.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('has valid attribute schemas, also when merged with the parent', () => {
    for (const category of CATEGORY_TREE) {
      const parent = attributeSchemaSchema.parse(category.attributes);
      for (const child of category.children) {
        const result = attributeSchemaSchema.safeParse(child.attributes);
        expect(result.error?.issues ?? [], child.slug).toEqual([]);
        const merged = mergeAttributeSchemas(parent, result.data ?? []);
        expect(attributeSchemaSchema.safeParse(merged).success, child.slug).toBe(true);
      }
    }
  });

  it('has text in every supported language', () => {
    const texts = localizedTexts(CATEGORY_TREE, 'tree', []);
    expect(texts.length).toBeGreaterThan(100);
    for (const [path, text] of texts) {
      for (const language of SUPPORTED_LANGUAGES) {
        expect(
          typeof text[language] === 'string' && text[language] !== '',
          `${path}.${language}`,
        ).toBe(true);
      }
    }
    expect(bySlug.get('mobiles')?.name.hi).toMatch(/[\u0900-\u097F]/);
  });

  it('does not repeat the fields every listing has', () => {
    const common =
      /^(title|description|condition|purchaseYear|reasonForSelling|price|askingPrice|negotiable|openToOffers|photos|images|video|location)$/;
    for (const category of allCategories) {
      for (const field of category.attributes) expect(field.key, category.slug).not.toMatch(common);
    }
  });

  it('has the example fields named in the brief', () => {
    const mobile = keysOf('mobiles', 'mobile-phones').join(' ');
    for (const pattern of [/\bbrand\b/, /\bmodel\b/, /ram/i, /storage/i, /battery/i]) {
      expect(mobile).toMatch(pattern);
    }
    const car = keysOf('vehicles', 'cars').join(' ');
    for (const pattern of [/year/i, /km/i, /fuel/i, /owner/i]) expect(car).toMatch(pattern);
    const sofa = keysOf('furniture', 'sofas').join(' ');
    for (const pattern of [/material/i, /size|seat|dimension|length|width/i])
      expect(sofa).toMatch(pattern);
  });
});
