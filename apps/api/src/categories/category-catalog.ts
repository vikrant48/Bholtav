import {
  type AttributeDefinition,
  attributeSchemaSchema,
  type CategoryDetail,
  type CategoryList,
  type CategorySummary,
  localizedTextSchema,
  mergeAttributeSchemas,
} from '@bholtav/validation';
import { z } from 'zod';

/** An active category as the API serves it (cached in Redis as JSON). */
export const categoryRecordSchema = z.object({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  slug: z.string(),
  name: localizedTextSchema,
  icon: z.string().nullable(),
  sortOrder: z.number().int(),
  /** This category's own fields (without the parent's). */
  attributes: attributeSchemaSchema,
});
export type CategoryRecord = z.output<typeof categoryRecordSchema>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function byOrder(a: CategoryRecord, b: CategoryRecord): number {
  return a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug);
}

/**
 * The active category tree, built once per load from the active rows. Sub-categories of an
 * inactive or missing parent are left out (they are unreachable in the apps).
 */
export class CategoryCatalog {
  private readonly byId = new Map<string, CategoryRecord>();
  private readonly bySlug = new Map<string, CategoryRecord>();
  private readonly childrenOf = new Map<string, CategoryRecord[]>();
  private readonly topLevel: CategoryRecord[];

  constructor(records: readonly CategoryRecord[]) {
    const ids = new Set(records.map((record) => record.id));
    const visible = records.filter(
      (record) => record.parentId === null || ids.has(record.parentId),
    );
    for (const record of visible) {
      this.byId.set(record.id, record);
      this.bySlug.set(record.slug, record);
      if (record.parentId !== null) {
        const siblings = this.childrenOf.get(record.parentId) ?? [];
        siblings.push(record);
        this.childrenOf.set(record.parentId, siblings);
      }
    }
    for (const siblings of this.childrenOf.values()) siblings.sort(byOrder);
    this.topLevel = visible.filter((record) => record.parentId === null).sort(byOrder);
  }

  /** By ID (UUID) or slug. */
  find(ref: string): CategoryRecord | undefined {
    return UUID.test(ref) ? this.byId.get(ref.toLowerCase()) : this.bySlug.get(ref);
  }

  /** IDs of the top-level categories, in display order. */
  topLevelIds(): string[] {
    return this.topLevel.map((record) => record.id);
  }

  children(record: CategoryRecord): readonly CategoryRecord[] {
    return this.childrenOf.get(record.id) ?? [];
  }

  /** Listings can be posted here: no active sub-categories. */
  isLeaf(record: CategoryRecord): boolean {
    return this.children(record).length === 0;
  }

  /** The fields a listing in this category has (parent's fields, then its own). */
  fieldsOf(record: CategoryRecord): AttributeDefinition[] {
    const parent = record.parentId === null ? undefined : this.byId.get(record.parentId);
    return mergeAttributeSchemas(parent?.attributes ?? [], record.attributes);
  }

  summary(record: CategoryRecord): CategorySummary {
    return {
      id: record.id,
      slug: record.slug,
      parentId: record.parentId,
      name: record.name,
      icon: record.icon,
      sortOrder: record.sortOrder,
      isLeaf: this.isLeaf(record),
    };
  }

  tree(): CategoryList {
    return {
      items: this.topLevel.map((record) => ({
        ...this.summary(record),
        children: this.children(record).map((child) => this.summary(child)),
      })),
    };
  }

  detail(record: CategoryRecord): CategoryDetail {
    const parent = record.parentId === null ? undefined : this.byId.get(record.parentId);
    return {
      ...this.summary(record),
      parent: parent === undefined ? null : this.summary(parent),
      children: this.children(record).map((child) => this.summary(child)),
      attributes: this.fieldsOf(record),
    };
  }
}
