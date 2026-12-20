import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type CategoryDetail,
  CategoryErrorCode,
  type CategoryList,
  type ListingDetails,
  listingDetailsSchema,
} from '@bholtav/validation';
import { createValidationException } from '../common/validation-exception.js';
import { CategoriesCache } from './categories.cache.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoryCatalog, type CategoryRecord } from './category-catalog.js';

export interface ValidatedListingDetails {
  readonly category: CategoryRecord;
  /** The details as they should be stored (text trimmed). */
  readonly details: ListingDetails;
}

@Injectable()
export class CategoriesService {
  /** Concurrent cache misses on this instance share one database read. */
  private loading: Promise<CategoryCatalog> | null = null;

  constructor(
    private readonly repository: CategoriesRepository,
    private readonly cache: CategoriesCache,
  ) {}

  async list(): Promise<CategoryList> {
    return (await this.catalog()).tree();
  }

  async get(ref: string): Promise<CategoryDetail> {
    const catalog = await this.catalog();
    const record = catalog.find(ref);
    if (record === undefined) throw new NotFoundException(CategoryErrorCode.NotFound);
    return catalog.detail(record);
  }

  /**
   * Checks `listing.details` against the category's attribute schema (used when a listing is
   * created or edited, Step 8). The category must be active and have no sub-categories.
   * Problems are reported as a 400 validation error at `details.<field>`. With `partial` (a draft),
   * required fields may still be missing.
   */
  async validateListingDetails(
    categoryId: string,
    details: unknown,
    now: Date = new Date(),
    options: { readonly partial?: boolean } = {},
  ): Promise<ValidatedListingDetails> {
    const catalog = await this.catalog();
    const category = catalog.find(categoryId);
    if (category === undefined || category.id !== categoryId.toLowerCase()) {
      throw new BadRequestException(CategoryErrorCode.NotFound);
    }
    if (!catalog.isLeaf(category)) throw new BadRequestException(CategoryErrorCode.NotSelectable);

    const result = listingDetailsSchema(catalog.fieldsOf(category), {
      now,
      ...(options.partial === undefined ? {} : { partial: options.partial }),
    }).safeParse(details);
    if (!result.success) {
      throw createValidationException(
        result.error.issues.map((issue) => ({
          message: issue.message,
          path: ['details', ...issue.path],
        })),
      );
    }
    return { category, details: result.data };
  }

  private async catalog(): Promise<CategoryCatalog> {
    const cached = await this.cache.get();
    if (cached !== undefined) return new CategoryCatalog(cached);
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(): Promise<CategoryCatalog> {
    const records = await this.repository.findActive();
    await this.cache.set(records);
    return new CategoryCatalog(records);
  }
}
