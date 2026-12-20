import { Inject, Injectable, Logger } from '@nestjs/common';
import { asc, categories, type Database, eq } from '@bholtav/db';
import { attributeSchemaSchema, localizedTextSchema } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import type { CategoryRecord } from './category-catalog.js';

@Injectable()
export class CategoriesRepository {
  private readonly logger = new Logger(CategoriesRepository.name);

  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * Every active category (a small table: read whole, from the replica). A row whose name or
   * attribute schema does not pass validation is left out and logged, so one bad row cannot take
   * down every category.
   */
  async findActive(): Promise<CategoryRecord[]> {
    const rows = await this.database.replica
      .select()
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.sortOrder));
    const records: CategoryRecord[] = [];
    for (const row of rows) {
      const name = localizedTextSchema.safeParse(row.name);
      const attributes = attributeSchemaSchema.safeParse(row.attributeSchema);
      if (!name.success || !attributes.success) {
        this.logger.error(
          `Category ${row.slug} (${row.id}) has an invalid name or attribute schema; skipped`,
        );
        continue;
      }
      records.push({
        id: row.id,
        parentId: row.parentId,
        slug: row.slug,
        name: name.data,
        icon: row.icon,
        sortOrder: row.sortOrder,
        attributes: attributes.data,
      });
    }
    return records;
  }
}
