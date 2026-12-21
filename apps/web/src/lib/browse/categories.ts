import type { CategorySummary, CategoryTreeNode } from '@bholtav/validation';

/** Where a category is in the tree: its top-level category and the category itself. */
export interface CategoryNodePlace {
  readonly top: CategoryTreeNode;
  readonly category: CategorySummary;
}

/** A category of the tree by ID or slug (as the search's `category` parameter allows). */
export function findCategoryByRef(
  tree: readonly CategoryTreeNode[],
  ref: string | undefined,
): CategoryNodePlace | null {
  if (ref === undefined) return null;
  const wanted = ref.toLowerCase();
  const matches = (category: CategorySummary) =>
    category.id.toLowerCase() === wanted || category.slug === wanted;
  for (const top of tree) {
    if (matches(top)) return { top, category: top };
    const child = top.children.find(matches);
    if (child !== undefined) return { top, category: child };
  }
  return null;
}
