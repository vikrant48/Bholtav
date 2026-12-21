import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Tx } from '@bholtav/db';
import {
  AuthErrorCode,
  type Favorite,
  FavoriteErrorCode,
  type FavoritesPage,
  type FavoritesQuery,
  type FavoriteStatus,
  ListingErrorCode,
  MAX_FAVORITES_PER_USER,
  ValidationMessage,
} from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { coverPhotosOf, isPublicListing, toSavedListing } from '../listings/saved-listing.view.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { FAVORITE_WRITE_LIMIT, SAVABLE_STATUSES } from './favorites.constants.js';
import { type FavoriteRecord, FavoritesRepository } from './favorites.repository.js';

/** One favourite as the list shows it. */
export function toFavorite(
  record: FavoriteRecord,
  cover: Parameters<typeof toSavedListing>[1],
  publicBaseUrl: string,
): Favorite {
  const listing = toSavedListing(record.listing, cover, publicBaseUrl);
  return {
    listing,
    savedAt: record.createdAt.toISOString(),
    priceAtSavePaise: record.priceAtSavePaise,
    priceDropped:
      listing.status !== 'unavailable' &&
      listing.pricePaise !== null &&
      listing.pricePaise < record.priceAtSavePaise,
  };
}

/**
 * Favourites (brief §2 "favorites", Step 13): a signed-in user saves listings to come back to.
 * Only the caller's own rows are ever read or written. The price at save time is kept for the
 * "price dropped" badge; the worker sends price-drop alerts from the same rows.
 */
@Injectable()
export class FavoritesService {
  constructor(
    private readonly repository: FavoritesRepository,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Saves a listing (idempotent: saving it again changes nothing, not even the price at save).
   * The listing must be live (active or reserved) and not the caller's own. The user's row is
   * locked, so concurrent saves cannot pass the limit together.
   */
  async save(userId: string, listingId: string): Promise<void> {
    await this.limiter.consume('user:favorite-write', userId, FAVORITE_WRITE_LIMIT);
    await this.repository.primary.transaction(async (tx) => {
      if (!(await lockActiveUser(tx, userId, 'no key update'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      if (await this.repository.exists(tx, userId, listingId)) return;
      const listing = await this.repository.findListing(tx, listingId);
      if (
        listing === undefined ||
        !(SAVABLE_STATUSES as readonly string[]).includes(listing.status) ||
        !isPublicListing(listing) ||
        listing.pricePaise === null
      ) {
        throw new NotFoundException(ListingErrorCode.NotFound);
      }
      if (listing.sellerId === userId) throw new ConflictException(FavoriteErrorCode.OwnListing);
      if ((await this.repository.count(tx, userId)) >= MAX_FAVORITES_PER_USER) {
        throw new ConflictException(FavoriteErrorCode.LimitReached);
      }
      await this.repository.insert(tx, {
        userId,
        listingId,
        priceAtSavePaise: listing.pricePaise,
      });
    });
  }

  /** Removes a saved listing (idempotent). */
  async remove(userId: string, listingId: string): Promise<void> {
    await this.limiter.consume('user:favorite-write', userId, FAVORITE_WRITE_LIMIT);
    await this.repository.delete(userId, listingId);
  }

  /** The user's favourites, newest first. Listings that are no longer public are `unavailable`. */
  async list(userId: string, query: FavoritesQuery): Promise<FavoritesPage> {
    let after: TimeKeyset | null = null;
    if (query.cursor !== undefined) {
      after = timeKeysetCursor.decode(query.cursor);
      if (after === null) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
    }
    const rows = await this.repository.page(userId, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const covers = await coverPhotosOf(
      this.repository.replica,
      page.filter((row) => isPublicListing(row.listing)).map((row) => row.listing.id),
    );
    const last = page.at(-1);
    return {
      items: page.map((row) =>
        toFavorite(row, covers.get(row.listing.id), this.env.MEDIA_PUBLIC_BASE_URL),
      ),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.listing.id })
          : null,
    };
  }

  /** Which of these listings the user saved (for the heart on result cards). */
  async status(userId: string, listingIds: readonly string[]): Promise<FavoriteStatus> {
    return { savedIds: await this.repository.savedIds(userId, listingIds) };
  }

  /** Account deletion, in its transaction. */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await this.repository.deleteAllOf(tx, userId);
  }
}
