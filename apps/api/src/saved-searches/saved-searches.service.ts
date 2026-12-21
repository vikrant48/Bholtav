import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  enqueueSavedSearchEvent,
  type SavedSearch as SavedSearchRow,
  SavedSearchOutboxEvent,
  type Tx,
} from '@bholtav/db';
import { type ListingMatchParams, listingMatchParamsSchema } from '@bholtav/search';
import {
  AuthErrorCode,
  type ListingSearchQuery,
  listingSearchQuerySchema,
  MAX_SAVED_SEARCH_NEW_MATCH_COUNT,
  MAX_SAVED_SEARCHES_PER_USER,
  type SavedSearch,
  savedSearchCreateSchema,
  SavedSearchErrorCode,
  type SavedSearchList,
  savedSearchParamsOf,
  type SavedSearchUpdateRequest,
} from '@bholtav/validation';
import type { z } from 'zod';
import { CategoriesService } from '../categories/categories.service.js';
import { lockActiveUser } from '../common/active-user.js';
import { createValidationException } from '../common/validation-exception.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { resolveAttributeFilters, roundOrigin } from '../search/listing-search.service.js';
import { stableJson } from '../search/search.cache.js';
import { SAVED_SEARCH_SEEN_LIMIT, SAVED_SEARCH_WRITE_LIMIT } from './saved-searches.constants.js';
import { type SavedSearchRecord, SavedSearchesRepository } from './saved-searches.repository.js';

export type SavedSearchCreateInput = z.output<typeof savedSearchCreateSchema>;

/** Where issues with the saved search's filters are reported. */
const PARAMS_PATH = ['params'] as const;

export function toSavedSearch(record: SavedSearchRecord): SavedSearch {
  const { search } = record;
  return {
    id: search.id,
    name: search.name,
    params: search.params,
    alertsEnabled: search.alertsEnabled,
    newMatchCount: Math.min(Math.max(record.newMatchCount, 0), MAX_SAVED_SEARCH_NEW_MATCH_COUNT),
    createdAt: search.createdAt.toISOString(),
  };
}

/** SHA-256 (hex) of the stable JSON of the parameters: the same search is saved once per user. */
export function savedSearchParamsHash(params: Record<string, string>): string {
  return createHash('sha256').update(stableJson(params)).digest('hex');
}

/**
 * The filters a new listing is matched against: the search without its sort, page, "posted
 * within" window and cursor. Categories and category fields come resolved (IDs and checked
 * filters), positions rounded to ~1 km like a search. Undefined and empty values are left out.
 */
export function toMatchParams(
  query: ListingSearchQuery,
  resolved: {
    readonly categoryId: string | undefined;
    readonly attributes: ListingMatchParams['attributes'];
  },
): z.output<typeof listingMatchParamsSchema> {
  const params: ListingMatchParams = {
    ...(query.q === undefined ? {} : { text: query.q }),
    ...(resolved.categoryId === undefined ? {} : { categoryId: resolved.categoryId }),
    ...(resolved.attributes === undefined || resolved.attributes.length === 0
      ? {}
      : { attributes: resolved.attributes }),
    ...(query.priceMin === undefined ? {} : { priceMin: query.priceMin }),
    ...(query.priceMax === undefined ? {} : { priceMax: query.priceMax }),
    ...(query.conditions.length === 0 ? {} : { conditions: query.conditions }),
    ...(query.verifiedOnly ? { verifiedOnly: true } : {}),
    ...(query.location === undefined ? {} : { origin: roundOrigin(query.location) }),
    ...(query.radiusKm === undefined ? {} : { radiusKm: query.radiusKm }),
  };
  // A server-side check: the worker parses the stored value with the same schema.
  return listingMatchParamsSchema.parse(params);
}

/**
 * Saved searches (brief §2 "saved searches with alerts", Step 13). A signed-in user saves the
 * filters of a search; the worker matches each newly published listing against them (percolator
 * index, kept in step through `saved_search.*` outbox events written here in the same transaction)
 * and adds in-app alerts. Only the caller's own searches are ever read or changed.
 */
@Injectable()
export class SavedSearchesService {
  constructor(
    private readonly repository: SavedSearchesRepository,
    private readonly categories: CategoriesService,
    private readonly limiter: RateLimiter,
  ) {}

  async list(userId: string): Promise<SavedSearchList> {
    return { items: (await this.repository.list(userId)).map(toSavedSearch) };
  }

  /**
   * Saves a search. `params` are validated exactly like a search request (issues are reported at
   * `params.<name>`); the category and category fields are resolved like the search does.
   */
  async create(userId: string, input: SavedSearchCreateInput): Promise<SavedSearch> {
    await this.limiter.consume('user:saved-search-write', userId, SAVED_SEARCH_WRITE_LIMIT);
    const parsed = listingSearchQuerySchema.safeParse(input.params);
    if (!parsed.success) {
      throw createValidationException(
        parsed.error.issues.map((issue) => ({
          message: issue.message,
          path: [...PARAMS_PATH, ...issue.path],
        })),
      );
    }
    const query = parsed.data;
    const params = savedSearchParamsOf(query);
    const scope = await this.categories.searchScope(query.category);
    const attributes = resolveAttributeFilters(
      query.attributes,
      scope.category?.fields ?? [],
      PARAMS_PATH,
    );
    const searchParams = toMatchParams(query, { categoryId: scope.category?.id, attributes });
    const paramsHash = savedSearchParamsHash(params);

    return this.repository.primary.transaction(async (tx) => {
      // Serialises the user's saves: the limit and the duplicate check hold under concurrency.
      if (!(await lockActiveUser(tx, userId, 'no key update'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      if (await this.repository.hasParams(tx, userId, paramsHash)) {
        throw new ConflictException(SavedSearchErrorCode.Duplicate);
      }
      if ((await this.repository.count(tx, userId)) >= MAX_SAVED_SEARCHES_PER_USER) {
        throw new ConflictException(SavedSearchErrorCode.LimitReached);
      }
      const created = await this.repository.insert(tx, {
        userId,
        name: input.name,
        params,
        paramsHash,
        searchParams,
        alertsEnabled: input.alertsEnabled,
      });
      await enqueueSavedSearchEvent(tx, SavedSearchOutboxEvent.Created, created);
      return toSavedSearch({ search: created, newMatchCount: 0 });
    });
  }

  /** Renames it or turns its alerts on or off. */
  async update(userId: string, id: string, input: SavedSearchUpdateRequest): Promise<SavedSearch> {
    await this.limiter.consume('user:saved-search-write', userId, SAVED_SEARCH_WRITE_LIMIT);
    return this.repository.primary.transaction(async (tx) => {
      const current = await this.lockOwned(tx, userId, id);
      await this.repository.update(tx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.alertsEnabled === undefined ? {} : { alertsEnabled: input.alertsEnabled }),
      });
      // The percolator document exists only while alerts are on; the name is read by the alert
      // job itself, so a rename needs no event.
      if (input.alertsEnabled !== undefined && input.alertsEnabled !== current.alertsEnabled) {
        await enqueueSavedSearchEvent(tx, SavedSearchOutboxEvent.Updated, current);
      }
      const record = await this.repository.find(tx, userId, id);
      if (record === undefined) throw new Error(`saved search ${id} vanished`);
      return toSavedSearch(record);
    });
  }

  async delete(userId: string, id: string): Promise<void> {
    await this.limiter.consume('user:saved-search-write', userId, SAVED_SEARCH_WRITE_LIMIT);
    await this.repository.primary.transaction(async (tx) => {
      const deleted = await this.repository.delete(tx, userId, id);
      if (deleted === undefined) throw new NotFoundException(SavedSearchErrorCode.NotFound);
      await enqueueSavedSearchEvent(tx, SavedSearchOutboxEvent.Deleted, deleted);
    });
  }

  /** The user opened the search: its "N new" count starts again from zero. */
  async markSeen(userId: string, id: string): Promise<void> {
    await this.limiter.consume('user:saved-search-seen', userId, SAVED_SEARCH_SEEN_LIMIT);
    if (!(await this.repository.markSeen(userId, id))) {
      throw new NotFoundException(SavedSearchErrorCode.NotFound);
    }
  }

  /**
   * Account deletion, in its transaction: deletes the user's saved searches and writes a
   * `saved_search.deleted` event for each, so the worker removes them from the percolator index.
   */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    for (const search of await this.repository.deleteAllOf(tx, userId)) {
      await enqueueSavedSearchEvent(tx, SavedSearchOutboxEvent.Deleted, search);
    }
  }

  private async lockOwned(tx: Tx, userId: string, id: string): Promise<SavedSearchRow> {
    const search = await this.repository.lockOwned(tx, userId, id);
    if (search === undefined) throw new NotFoundException(SavedSearchErrorCode.NotFound);
    return search;
  }
}
