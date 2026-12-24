import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type AttributeDefinition,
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

/** What search needs to know about the category filter (Step 11). */
export interface SearchCategoryScope {
  /** The chosen category and the fields its listings have, or undefined when none is chosen. */
  readonly category: { readonly id: string; readonly fields: AttributeDefinition[] } | undefined;
  /** The categories the category facet lists: the chosen one's children, or the top level. */
  readonly facetCategoryIds: readonly string[];
}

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
   * The category a search filters by (ID or slug). An unknown or inactive category is a 400
   * (`category.not_found`), so a stale link does not silently show everything.
   */
  async searchScope(ref: string | undefined): Promise<SearchCategoryScope> {
    const catalog = await this.catalog();
    if (ref === undefined) return { category: undefined, facetCategoryIds: catalog.topLevelIds() };
    const record = catalog.find(ref);
    if (record === undefined) throw new BadRequestException(CategoryErrorCode.NotFound);
    return {
      category: { id: record.id, fields: catalog.fieldsOf(record) },
      facetCategoryIds: catalog.children(record).map((child) => child.id),
    };
  }

  /**
   * Checks `listing.details` against the category's attribute schema (used when a listing is
   * created or edited, Step 8). The category must be active and have no sub-categories.
   * Problems are reported as a 400 validation error at `details.<field>`. With `partial` (a draft),
   * required fields may still be missing. `previous` (the saved details) keeps values of options
   * deprecated since then valid (Step 20).
   */
  async validateListingDetails(
    categoryId: string,
    details: unknown,
    now: Date = new Date(),
    options: { readonly partial?: boolean; readonly previous?: ListingDetails } = {},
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
      ...(options.previous === undefined ? {} : { previous: options.previous }),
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
