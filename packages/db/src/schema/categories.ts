import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AttributeDefinition, LocalizedText } from '@bholtav/validation';
import { auditTimestamps, uuidV7PrimaryKey } from './columns.js';

/**
 * Listing categories, two levels: top-level categories (Mobiles, Vehicles…) and their
 * sub-categories (Mobile Phones, Cars…). Listings go in a sub-category, or in a top-level category
 * that has no sub-categories. The two-level limit is enforced by a trigger (migration 0004).
 *
 * `attributeSchema` lists the extra listing fields of this category (validated with
 * `attributeSchemaSchema` from @bholtav/validation before it is written); a sub-category inherits
 * its parent's fields. Names and labels are `{ en, hi, … }` texts.
 *
 * Source of truth (Step 20, user decision): the database. Admins edit categories in the admin panel;
 * `pnpm db:seed-categories` only adds what is missing. Locked once created (search, saved searches
 * and listings use them): the slug and the parent (trigger `categories_lock_identity`), and, checked
 * by the API with `checkCategoryChange`, field keys, field types and option values (a removed option
 * is marked `deprecated` instead).
 */
export const categories = pgTable(
  'categories',
  {
    id: uuidV7PrimaryKey(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'restrict',
    }),
    /** URL slug, unique across all categories (e.g. `mobile-phones`). Never reused. */
    slug: text('slug').notNull().unique('categories_slug_key'),
    name: jsonb('name').$type<LocalizedText>().notNull(),
    /** Icon name the apps draw from their own icon set. */
    icon: text('icon'),
    attributeSchema: jsonb('attribute_schema')
      .$type<AttributeDefinition[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Inactive categories are hidden and take no new listings; existing listings keep them. */
    isActive: boolean('is_active').notNull().default(true),
    ...auditTimestamps(),
  },
  (t) => [
    index('categories_parent_id_idx').on(t.parentId, t.sortOrder),
    check(
      'categories_slug_check',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.slug}) <= 64`,
    ),
    check('categories_parent_check', sql`${t.parentId} <> ${t.id}`),
    // coalesce: without an "en" key jsonb_typeof(...) is NULL, which a CHECK lets through.
    check(
      'categories_name_check',
      sql`jsonb_typeof(${t.name}) = 'object' AND coalesce(jsonb_typeof(${t.name} -> 'en'), '') = 'string'`,
    ),
    check('categories_icon_check', sql`char_length(${t.icon}) BETWEEN 1 AND 64`),
    check('categories_attribute_schema_check', sql`jsonb_typeof(${t.attributeSchema}) = 'array'`),
  ],
);

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
