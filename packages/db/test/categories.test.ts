// Integration test: needs the PostgreSQL from docker-compose.yml.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  CATEGORY_TREE,
  createDatabase,
  type Database,
  type SeedCategory,
  seedCategories,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-categories-test' });
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    return cause?.code ?? (error as { code?: string }).code;
  }
  return undefined;
}
const CHECK_VIOLATION = '23514';
const FOREIGN_KEY_VIOLATION = '23503';

const name = (en: string) => ({ en, hi: en });

describe('seedCategories', () => {
  it('writes the whole tree, in order, idempotently', async () => {
    const expectedChildren = CATEGORY_TREE.reduce((sum, c) => sum + c.children.length, 0);
    expect(await seedCategories(db.primary)).toEqual({
      topLevel: CATEGORY_TREE.length,
      subCategories: expectedChildren,
      inserted: CATEGORY_TREE.length + expectedChildren,
      extended: 0,
    });
    const before = await db.primary.select().from(categories);
    expect(before).toHaveLength(CATEGORY_TREE.length + expectedChildren);

    expect(await seedCategories(db.primary)).toMatchObject({ inserted: 0, extended: 0 });
    const after = await db.primary.select().from(categories);
    expect(after.map((row) => row.id).sort()).toEqual(before.map((row) => row.id).sort());

    const mobiles = after.find((row) => row.slug === 'mobiles');
    const phones = after.find((row) => row.slug === 'mobile-phones');
    expect(mobiles?.parentId).toBeNull();
    expect(phones?.parentId).toBe(mobiles?.id);
    expect(phones?.attributeSchema.length).toBeGreaterThan(0);
    const topLevel = after
      .filter((row) => row.parentId === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(topLevel.map((row) => row.slug)).toEqual(CATEGORY_TREE.map((c) => c.slug));
  });

  it('is insert-only: keeps admin edits and adds only missing fields and options', async () => {
    const label = name('Colour');
    const tree: SeedCategory[] = [
      {
        slug: 'seed-insert-only',
        name: name('Seeded'),
        icon: 'box',
        attributes: [
          {
            key: 'colour',
            type: 'select',
            label,
            options: [
              { value: 'red', label: name('Red') },
              { value: 'blue', label: name('Blue') },
            ],
          },
        ],
        children: [],
      },
    ];
    await seedCategories(db.primary, tree);
    await db.primary
      .update(categories)
      .set({
        name: name('Edited by an admin'),
        isActive: false,
        attributeSchema: [
          {
            key: 'colour',
            type: 'select',
            label: name('Shade'),
            required: true,
            filterable: false,
            options: [
              { value: 'red', label: name('Red') },
              { value: 'blue', label: name('Blue'), deprecated: true },
            ],
          },
        ],
      })
      .where(eq(categories.slug, 'seed-insert-only'));

    const grown: SeedCategory[] = [
      {
        slug: 'seed-insert-only',
        name: name('Seeded'),
        icon: 'box',
        children: [],
        attributes: [
          {
            key: 'colour',
            type: 'select',
            label,
            options: [
              { value: 'red', label: name('Red') },
              { value: 'blue', label: name('Blue') },
              { value: 'green', label: name('Green') },
            ],
          },
          { key: 'boxed', type: 'boolean', label: name('Boxed') },
        ],
      },
    ];
    expect(await seedCategories(db.primary, grown)).toMatchObject({ inserted: 0, extended: 1 });
    const [row] = await db.primary
      .select()
      .from(categories)
      .where(eq(categories.slug, 'seed-insert-only'));
    expect(row?.name).toEqual(name('Edited by an admin'));
    expect(row?.isActive).toBe(false);
    const colour = row?.attributeSchema[0];
    expect(colour?.label).toEqual(name('Shade'));
    expect(colour?.type === 'select' && colour.options.map((option) => option.value)).toEqual([
      'red',
      'blue',
      'green',
    ]);
    expect(colour?.type === 'select' && colour.options[1]?.deprecated).toBe(true);
    expect(row?.attributeSchema.map((field) => field.key)).toEqual(['colour', 'boxed']);
  });

  it('validates every schema before writing anything', async () => {
    const broken: SeedCategory[] = [
      {
        slug: 'seed-broken',
        name: name('Broken'),
        icon: 'x',
        attributes: [],
        children: [
          {
            slug: 'seed-broken-child',
            name: name('Child'),
            icon: 'x',
            attributes: [{ key: 'Bad Key', label: name('Bad'), type: 'boolean' }],
          },
        ],
      },
    ];
    await expect(seedCategories(db.primary, broken)).rejects.toThrow(/seed-broken-child/);
    expect(
      await db.primary.select().from(categories).where(eq(categories.slug, 'seed-broken')),
    ).toEqual([]);
  });
});

describe('categories table', () => {
  async function insert(slug: string, parentId: string | null = null) {
    const [row] = await db.primary
      .insert(categories)
      .values({ slug, parentId, name: name(slug) })
      .returning();
    if (row === undefined) throw new Error('no row');
    return row;
  }

  it('allows only two levels', async () => {
    const top = await insert('depth-top');
    const child = await insert('depth-child', top.id);
    expect(await sqlState(insert('depth-grandchild', child.id))).toBe(CHECK_VIOLATION);
    const other = await insert('depth-other');
    expect(
      await sqlState(
        db.primary.update(categories).set({ parentId: other.id }).where(eq(categories.id, top.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary.update(categories).set({ parentId: top.id }).where(eq(categories.id, top.id)),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('keeps a parent with sub-categories', async () => {
    const top = await insert('restrict-top');
    await insert('restrict-child', top.id);
    expect(await sqlState(db.primary.delete(categories).where(eq(categories.id, top.id)))).toBe(
      FOREIGN_KEY_VIOLATION,
    );
  });

  it('rejects malformed slugs, names, icons and schemas', async () => {
    const bad: Partial<typeof categories.$inferInsert>[] = [
      { slug: 'Bad Slug' },
      { slug: 'trailing-' },
      { slug: 'x'.repeat(65) },
      { slug: 'no-english', name: { hi: 'नाम' } as unknown as { en: string } },
      { slug: 'empty-icon', icon: '' },
      { slug: 'object-schema', attributeSchema: {} as unknown as [] },
    ];
    for (const values of bad) {
      expect(
        await sqlState(
          db.primary.insert(categories).values({ slug: 'x', name: name('x'), ...values }),
        ),
        JSON.stringify(values),
      ).toBe(CHECK_VIOLATION);
    }
  });

  it('never changes a slug or a parent once the category exists', async () => {
    const top = await insert('locked-top');
    const child = await insert('locked-child', top.id);
    const other = await insert('locked-other');
    expect(
      await sqlState(
        db.primary.update(categories).set({ slug: 'renamed' }).where(eq(categories.id, top.id)),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        db.primary
          .update(categories)
          .set({ parentId: other.id })
          .where(eq(categories.id, child.id)),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it('keeps updated_at current', async () => {
    const row = await insert('updated-at');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [updated] = await db.primary
      .update(categories)
      .set({ sortOrder: 5 })
      .where(eq(categories.id, row.id))
      .returning();
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(row.updatedAt.getTime());
  });
});
