import { attributeSchemaSchema, type AttributeDefinition } from '@bholtav/validation';
import { eq, sql } from 'drizzle-orm';
import { CATEGORY_TREE, type SeedCategory, type SeedSubCategory } from './category-data.js';
import type { Db } from './client.js';
import { categories, type NewCategory } from './schema/categories.js';

/** Gap between sort orders, so a category can later be placed between two without renumbering. */
const SORT_STEP = 10;

function checkedAttributes(category: SeedSubCategory): AttributeDefinition[] {
  const result = attributeSchemaSchema.safeParse(category.attributes);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(
      `Category "${category.slug}" has an invalid attribute schema: ${problems.join('; ')}`,
    );
  }
  return result.data;
}

export interface CategorySeedResult {
  /** Top-level categories in the seed tree. */
  readonly topLevel: number;
  /** Sub-categories in the seed tree. */
  readonly subCategories: number;
  /** Categories that did not exist and were inserted. */
  readonly inserted: number;
  /** Existing categories that got missing fields or options added. */
  readonly extended: number;
}

/**
 * Adds to a stored attribute schema what the seed has and it lacks: fields with a new key (at the
 * end) and, for a select / multiselect field of the same type, options with a new value. Nothing
 * stored is ever changed or removed: labels, order, required, filterable, bounds and deprecated
 * flags stay as the admins left them; a seeded field whose type differs from the stored one is
 * skipped. Returns the merged schema and whether anything was added.
 */
export function mergeSeedAttributes(
  stored: readonly AttributeDefinition[],
  seeded: readonly AttributeDefinition[],
): { readonly schema: AttributeDefinition[]; readonly changed: boolean } {
  const storedByKey = new Map(stored.map((field) => [field.key, field]));
  let changed = false;
  const schema = stored.map((field) => {
    const seed = seeded.find((candidate) => candidate.key === field.key);
    if (
      seed === undefined ||
      (field.type !== 'select' && field.type !== 'multiselect') ||
      seed.type !== field.type
    ) {
      return field;
    }
    const known = new Set(field.options.map((option) => option.value));
    const added = seed.options.filter((option) => !known.has(option.value));
    if (added.length === 0) return field;
    changed = true;
    return { ...field, options: [...field.options, ...added] };
  });
  for (const field of seeded) {
    if (!storedByKey.has(field.key)) {
      schema.push(field);
      changed = true;
    }
  }
  return { schema, changed };
}

/** The stored schema with the seed's additions, validated (it must stay a valid schema). */
function merged(
  slug: string,
  stored: readonly AttributeDefinition[],
  seeded: readonly AttributeDefinition[],
): AttributeDefinition[] | null {
  const result = mergeSeedAttributes(stored, seeded);
  if (!result.changed) return null;
  const parsed = attributeSchemaSchema.safeParse(result.schema);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(
      `Category "${slug}": adding the seeded fields gives an invalid schema: ${problems.join('; ')}`,
    );
  }
  return parsed.data;
}

/**
 * Inserts the categories of the seed tree (src/category-data.ts) that are missing, and adds the
 * seeded fields and options that existing categories lack (Step 20, user decision: the database is
 * the source of truth; admins edit categories in the admin panel). INSERT-ONLY: never changes a
 * name, icon, order, open/closed state, parent or any stored field of an existing category, so admin
 * edits survive. Matched by slug, so IDs stay stable. Safe in every environment (reference data)
 * and idempotent. Validates every seeded schema first, in full, before writing anything.
 */
export async function seedCategories(
  db: Db,
  tree: readonly SeedCategory[] = CATEGORY_TREE,
): Promise<CategorySeedResult> {
  const prepared = tree.map((category) => ({
    category,
    attributes: checkedAttributes(category),
    children: category.children.map((child) => ({ child, attributes: checkedAttributes(child) })),
  }));

  let subCategories = 0;
  let inserted = 0;
  let extended = 0;
  await db.transaction(async (tx) => {
    // One seeding at a time (two concurrent runs would both try to insert the same slugs).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('bholtav:seed-categories'))`);
    const existing = new Map(
      (
        await tx
          .select({
            id: categories.id,
            slug: categories.slug,
            attributeSchema: categories.attributeSchema,
          })
          .from(categories)
      ).map((row) => [row.slug, row]),
    );

    async function upsert(
      slug: string,
      values: Omit<NewCategory, 'slug' | 'attributeSchema'>,
      attributes: AttributeDefinition[],
    ): Promise<string> {
      const found = existing.get(slug);
      if (found !== undefined) {
        const schema = merged(slug, found.attributeSchema, attributes);
        if (schema !== null) {
          await tx
            .update(categories)
            .set({ attributeSchema: schema })
            .where(eq(categories.id, found.id));
          extended += 1;
        }
        return found.id;
      }
      const [row] = await tx
        .insert(categories)
        .values({ slug, ...values, attributeSchema: attributes })
        .returning({ id: categories.id });
      if (row === undefined) throw new Error(`seed: no row for category ${slug}`);
      inserted += 1;
      return row.id;
    }

    for (const [index, { category, attributes, children }] of prepared.entries()) {
      const parentId = await upsert(
        category.slug,
        {
          parentId: null,
          name: category.name,
          icon: category.icon,
          sortOrder: (index + 1) * SORT_STEP,
          isActive: true,
        },
        attributes,
      );
      for (const [childIndex, { child, attributes: childAttributes }] of children.entries()) {
        await upsert(
          child.slug,
          {
            parentId,
            name: child.name,
            icon: child.icon,
            sortOrder: (childIndex + 1) * SORT_STEP,
            isActive: true,
          },
          childAttributes,
        );
        subCategories += 1;
      }
    }
  });
  return { topLevel: prepared.length, subCategories, inserted, extended };
}
