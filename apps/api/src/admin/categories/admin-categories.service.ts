import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { asc, type Category, categories, type Database, eq, sql, type Tx } from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  type AdminCategory,
  type AdminCategoryTree,
  AdminErrorCode,
  attributeSchemaSchema,
  checkCategoryChange,
  type CreateCategoryRequest,
  localizedTextSchema,
  type UpdateCategoryRequest,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { AuditLogRepository } from '../../auth/repositories/audit-log.repository.js';
import { CategoriesCache } from '../../categories/categories.cache.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { ADMIN_WRITE_LIMIT } from '../admin.constants.js';

const PG_UNIQUE_VIOLATION = '23505';

function pgCode(error: unknown): unknown {
  const cause = (error as { cause?: unknown }).cause ?? error;
  return (cause as { code?: unknown }).code;
}

/**
 * A stored row as the editor sees it. Rows are written only through validated paths (seed, this
 * editor), so a row that does not parse is a broken database: it is shown with an empty schema
 * and logged rather than taking the whole editor down.
 */
function toAdminCategory(row: Category, logger: Logger): AdminCategory {
  const name = localizedTextSchema.safeParse(row.name);
  const attributes = attributeSchemaSchema.safeParse(row.attributeSchema);
  if (!name.success || !attributes.success) {
    logger.error(`Category ${row.slug} (${row.id}) has an invalid name or attribute schema`);
  }
  return {
    id: row.id,
    slug: row.slug,
    parentId: row.parentId,
    name: name.success ? name.data : { en: row.slug },
    icon: row.icon,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    attributeSchema: attributes.success ? attributes.data : [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The category + field editor (admins only, Step 20; user decision: the database is the source of
 * truth, `pnpm db:seed-categories` only adds what is missing). Two levels only. Admins add
 * categories and sub-categories, fields and options, change labels, order, required, min/max and
 * filterable, and close or reopen a category. Locked (search, saved searches and listings use
 * them): slugs, parents, field keys and types, option values; an option is retired by marking it
 * `deprecated` (hidden for new listings, kept by listings that have it). New field keys need no
 * search mapping change (listing attributes are indexed as nested key/value pairs).
 *
 * Every change is audit-logged in its transaction and clears the category cache.
 */
@Injectable()
export class AdminCategoriesService {
  private readonly logger = new Logger(AdminCategoriesService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly cache: CategoriesCache,
    private readonly audit: AuditLogRepository,
    private readonly limiter: RateLimiter,
  ) {}

  /** The whole tree in order, closed categories and deprecated options included. */
  async list(): Promise<AdminCategoryTree> {
    const rows = await this.database.primary
      .select()
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.slug));
    const all = rows.map((row) => toAdminCategory(row, this.logger));
    return {
      items: all
        .filter((category) => category.parentId === null)
        .map((top) => ({
          ...top,
          children: all.filter((child) => child.parentId === top.id),
        })),
    };
  }

  async create(
    admin: AuthContext,
    input: CreateCategoryRequest,
    meta: RequestMeta,
  ): Promise<AdminCategory> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    let created: AdminCategory;
    try {
      created = await this.database.primary.transaction(async (tx) => {
        if (input.parentId !== null) {
          const [parent] = await tx
            .select({ id: categories.id, parentId: categories.parentId })
            .from(categories)
            .where(eq(categories.id, input.parentId))
            .for('share');
          // Two levels only: the parent must be a top-level category.
          if (parent === undefined || parent.parentId !== null) {
            throw new BadRequestException(AdminErrorCode.CategoryParentInvalid);
          }
        }
        const sortOrder = input.sortOrder ?? (await this.nextSortOrder(tx, input.parentId));
        const [row] = await tx
          .insert(categories)
          .values({
            slug: input.slug,
            parentId: input.parentId,
            name: input.name,
            icon: input.icon,
            sortOrder,
            isActive: input.isActive,
            attributeSchema: input.attributeSchema,
          })
          .returning();
        if (row === undefined) throw new Error('category insert returned no row');
        await this.audit.write(tx, {
          actorType: 'admin',
          actorUserId: admin.userId,
          action: ADMIN_AUDIT_ACTIONS.CategoryCreated,
          entityType: 'category',
          entityId: row.id,
          meta,
          metadata: {
            slug: row.slug,
            parentId: row.parentId,
            fields: input.attributeSchema.map((field) => field.key),
          },
        });
        return toAdminCategory(row, this.logger);
      });
    } catch (error) {
      if (pgCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException(AdminErrorCode.CategorySlugTaken);
      }
      throw error;
    }
    await this.cache.invalidate();
    return created;
  }

  async update(
    admin: AuthContext,
    id: string,
    input: UpdateCategoryRequest,
    meta: RequestMeta,
  ): Promise<AdminCategory> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    const updated = await this.database.primary.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, id))
        .for('update');
      if (current === undefined) throw new NotFoundException(AdminErrorCode.CategoryNotFound);
      const before = toAdminCategory(current, this.logger);
      if (input.attributeSchema !== undefined) {
        const locked = checkCategoryChange(before, {
          slug: before.slug,
          parentId: before.parentId,
          attributeSchema: input.attributeSchema,
        });
        if (locked.length > 0) {
          throw new ConflictException(AdminErrorCode.CategoryLockedChange);
        }
      }
      const [row] = await tx
        .update(categories)
        .set({
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.icon === undefined ? {} : { icon: input.icon }),
          ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
          ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
          ...(input.attributeSchema === undefined
            ? {}
            : { attributeSchema: input.attributeSchema }),
          updatedAt: sql`now()`,
        })
        .where(eq(categories.id, id))
        .returning();
      if (row === undefined) throw new NotFoundException(AdminErrorCode.CategoryNotFound);
      const after = toAdminCategory(row, this.logger);
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.CategoryUpdated,
        entityType: 'category',
        entityId: id,
        meta,
        metadata: {
          slug: row.slug,
          changed: Object.keys(input),
          before: pick(before, input),
          after: pick(after, input),
        },
      });
      return after;
    });
    await this.cache.invalidate();
    return updated;
  }

  private async nextSortOrder(tx: Tx, parentId: string | null): Promise<number> {
    const result = await tx.execute<{ next: number }>(sql`
      SELECT COALESCE(max(sort_order), -1)::int + 1 AS next FROM categories
      WHERE parent_id IS NOT DISTINCT FROM ${parentId}
    `);
    return result.rows[0]?.next ?? 0;
  }
}

/** The edited parts of a category (audit before / after). */
function pick(category: AdminCategory, input: UpdateCategoryRequest): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input) as (keyof UpdateCategoryRequest)[]) {
    out[key] = category[key];
  }
  return out;
}
