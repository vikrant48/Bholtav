import { attributeSchemaSchema, type AttributeDefinition } from '@bholtav/validation';
import { CATEGORY_TREE, type SeedCategory, type SeedSubCategory } from './category-data.js';
import type { Db } from './client.js';
import { categories } from './schema/categories.js';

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
  readonly topLevel: number;
  readonly subCategories: number;
}

/**
 * Writes the category tree (src/category-data.ts) to the database. Reference data: safe to run in
 * every environment, including production, and idempotent (matched by slug, so IDs stay stable).
 * Categories not in the tree are left alone. Validates every attribute schema first, in full,
 * before writing anything.
 *
 * TODO(Step 20 – Admin panel): once admins can edit categories, this overwrites their changes to
 * seeded categories; switch it to insert-only for categories that already exist.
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
  await db.transaction(async (tx) => {
    for (const [index, { category, attributes, children }] of prepared.entries()) {
      const values = {
        parentId: null,
        name: category.name,
        icon: category.icon,
        attributeSchema: attributes,
        sortOrder: (index + 1) * SORT_STEP,
        isActive: true,
      };
      const [parent] = await tx
        .insert(categories)
        .values({ slug: category.slug, ...values })
        .onConflictDoUpdate({ target: categories.slug, set: values })
        .returning({ id: categories.id });
      if (parent === undefined) throw new Error(`seed: no row for category ${category.slug}`);

      for (const [childIndex, { child, attributes: childAttributes }] of children.entries()) {
        const childValues = {
          parentId: parent.id,
          name: child.name,
          icon: child.icon,
          attributeSchema: childAttributes,
          sortOrder: (childIndex + 1) * SORT_STEP,
          isActive: true,
        };
        await tx
          .insert(categories)
          .values({ slug: child.slug, ...childValues })
          .onConflictDoUpdate({ target: categories.slug, set: childValues });
        subCategories += 1;
      }
    }
  });
  return { topLevel: prepared.length, subCategories };
}
