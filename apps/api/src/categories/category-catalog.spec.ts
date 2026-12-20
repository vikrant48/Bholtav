import { CategoryCatalog, type CategoryRecord } from './category-catalog.js';

const label = (en: string) => ({ en, hi: en });
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

function record(
  n: number,
  slug: string,
  parent: number | null,
  sortOrder: number,
  attributes: CategoryRecord['attributes'] = [],
): CategoryRecord {
  return {
    id: id(n),
    parentId: parent === null ? null : id(parent),
    slug,
    name: label(slug),
    icon: null,
    sortOrder,
    attributes,
  };
}

const brand = {
  key: 'brand',
  label: label('Brand'),
  type: 'text' as const,
  required: false,
  filterable: false as const,
};
const year = {
  key: 'year',
  label: label('Year'),
  type: 'year' as const,
  min: 1990,
  required: true,
  filterable: true,
};

const catalog = new CategoryCatalog([
  record(2, 'vehicles', null, 20, [brand]),
  record(1, 'mobiles', null, 10),
  record(21, 'bikes', 2, 20),
  record(20, 'cars', 2, 10, [year]),
  record(10, 'phones', 1, 10),
  record(99, 'orphan', 98, 10), // parent inactive (not loaded)
  record(3, 'books', null, 30),
]);

describe('CategoryCatalog', () => {
  it('builds the tree in display order and hides orphans', () => {
    const tree = catalog.tree();
    expect(tree.items.map((item) => [item.slug, item.children.map((child) => child.slug)])).toEqual(
      [
        ['mobiles', ['phones']],
        ['vehicles', ['cars', 'bikes']],
        ['books', []],
      ],
    );
    expect(catalog.find('orphan')).toBeUndefined();
  });

  it('finds by slug or ID (case-insensitive UUID)', () => {
    expect(catalog.find('cars')?.id).toBe(id(20));
    expect(catalog.find(id(20).toUpperCase())?.slug).toBe('cars');
    expect(catalog.find('nothing')).toBeUndefined();
  });

  it('marks leaves: sub-categories and top-level categories without children', () => {
    const leaf = (slug: string) => {
      const found = catalog.find(slug);
      return found === undefined ? undefined : catalog.isLeaf(found);
    };
    expect([leaf('vehicles'), leaf('cars'), leaf('books')]).toEqual([false, true, true]);
  });

  it('returns details with the parent fields merged in', () => {
    const cars = catalog.find('cars');
    if (cars === undefined) throw new Error('missing');
    const detail = catalog.detail(cars);
    expect(detail.parent?.slug).toBe('vehicles');
    expect(detail.children).toEqual([]);
    expect(detail.attributes.map((field) => field.key)).toEqual(['brand', 'year']);
    expect(detail.isLeaf).toBe(true);
  });
});
