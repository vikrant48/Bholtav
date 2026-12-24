import { createHash } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  enqueueListingEvent,
  type Listing,
  ListingOutboxEvent,
  type ListingOutboxEventType,
  type Media as MediaRow,
  type Tx,
} from '@bholtav/db';
import {
  AuthErrorCode,
  createCursorCodec,
  ListingErrorCode,
  listingPublishRequirementsSchema,
  type MyListing,
  type MyListingsPage,
  type MyListingsQuery,
  OrderErrorCode,
  type PublicListing,
  type PublicListingQuery,
  ValidationMessage,
  type WriteListingRequest,
} from '@bholtav/validation';
import { z } from 'zod';
import type { RequestMeta } from '../auth/auth.types.js';
import { CategoriesService } from '../categories/categories.service.js';
import { createValidationException, type SchemaIssue } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { MediaRepository } from '../media/media.repository.js';
import { NewAccountLimitsService } from '../moderation/new-account-limits.service.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { endListingReservation } from '../offers/reservation-ending.js';
import { findOpenOrderOfListing } from '../orders/order-records.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { ListingsCache } from './listings.cache.js';
import {
  LISTING_CREATE_LIMIT,
  LISTING_WRITE_LIMIT,
  MAX_DRAFTS_PER_SELLER,
} from './listings.constants.js';
import { type ListingContent, ListingsRepository } from './listings.repository.js';
import { distanceKm, toMyListing, toMyListingSummary, toPublicListing } from './listings.view.js';

const DAY_MS = 24 * 3600_000;

/** Statuses in which the seller may still change the listing. */
const EDITABLE = new Set<Listing['status']>([
  'draft',
  'rejected',
  'pending_review',
  'active',
  'expired',
]);
/** Statuses in which the listing may be incomplete (not seen by buyers, not waiting for review). */
const INCOMPLETE_ALLOWED = new Set<Listing['status']>(['draft', 'rejected']);

/** Fields whose change sends a live listing through the automatic checks again (Step 19). */
const REMODERATED_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'details',
  'categoryId',
  'photoIds',
  'pricePaise',
]);

const cursorCodec = createCursorCodec(z.object({ id: z.uuid() }));

/** Who opened a public listing page (for view counting). */
export interface ListingViewer {
  readonly userId: string | undefined;
  readonly meta: RequestMeta;
}

/**
 * Listings (brief §2 sell flow, Step 8): drafts, publishing, editing, sold, renew, delete.
 *
 * Every change runs in one transaction with the listing locked (`SELECT … FOR UPDATE`, scoped to
 * the seller: other users' listings answer 404), writes an outbox event, and invalidates the cached
 * public view after commit. The database enforces the lifecycle (trigger) and completeness (CHECK)
 * as well.
 */
@Injectable()
export class ListingsService {
  constructor(
    private readonly listings: ListingsRepository,
    private readonly media: MediaRepository,
    private readonly categories: CategoriesService,
    private readonly cache: ListingsCache,
    private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
    private readonly newAccountLimits: NewAccountLimitsService,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  // ---- Seller ----------------------------------------------------------------------------------

  async create(sellerId: string, input: WriteListingRequest, now = new Date()): Promise<MyListing> {
    await this.limiter.consume('user:listing-create', sellerId, LISTING_CREATE_LIMIT);
    const result = await this.listings.primary.transaction(async (tx) => {
      if ((await this.listings.lockSeller(tx, sellerId)) !== 'active') {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      if ((await this.listings.countDrafts(tx, sellerId)) >= MAX_DRAFTS_PER_SELLER) {
        throw new ConflictException(ListingErrorCode.TooManyDrafts);
      }
      const content = await this.content(null, input, now, true);
      this.checkPrices({
        pricePaise: content.pricePaise ?? null,
        minPricePaise: content.minPricePaise ?? null,
      });
      const listing = await this.listings.insertDraft(tx, sellerId, content);
      const mediaRows = await this.attachMedia(tx, listing, [], input, true);
      await this.event(tx, ListingOutboxEvent.DraftCreated, listing, null);
      return { listing, mediaRows };
    });
    return toMyListing(result.listing, result.mediaRows, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /**
   * Changes fields. A draft (or rejected listing) may stay incomplete; a listing that is waiting
   * for review, live or expired must stay complete (checked like publishing).
   */
  async update(
    sellerId: string,
    id: string,
    input: WriteListingRequest,
    now = new Date(),
  ): Promise<MyListing> {
    await this.limiter.consume('user:listing-write', sellerId, LISTING_WRITE_LIMIT);
    const result = await this.listings.primary.transaction(async (tx) => {
      const current = await this.lockOwned(tx, sellerId, id);
      if (!EDITABLE.has(current.status)) {
        throw new ConflictException(ListingErrorCode.InvalidState);
      }
      const lenient = INCOMPLETE_ALLOWED.has(current.status);
      const currentMedia = await this.listings.mediaOf(id, tx);
      const content = await this.content(current, input, now, lenient);
      const merged = { ...current, ...content };
      this.checkPrices(merged);
      const mediaRows = await this.attachMedia(tx, current, currentMedia, input, lenient);
      if (!lenient) await this.assertPublishable(merged, mediaRows, now, current);
      const listing = await this.listings.update(tx, id, content);
      const fields = Object.keys(input).sort();
      await this.event(tx, ListingOutboxEvent.Updated, listing, current.status, {
        fields,
        previousPricePaise: current.pricePaise,
        pricePaise: listing.pricePaise,
        // Step 19: the worker checks a live listing again when its content changed (title,
        // description, details, photos, price): clear violations reject it, uncertain cases hide
        // it for a moderator.
        remoderate:
          current.status === 'active' && fields.some((field) => REMODERATED_FIELDS.has(field)),
      });
      return { listing, mediaRows };
    });
    await this.cache.invalidate(id);
    return toMyListing(result.listing, result.mediaRows, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /** Sends a complete draft (or a fixed rejected listing) to review (automatic moderation). */
  async publish(sellerId: string, id: string, now = new Date()): Promise<MyListing> {
    await this.limiter.consume('user:listing-write', sellerId, LISTING_WRITE_LIMIT);
    const result = await this.listings.primary.transaction(async (tx) => {
      const current = await this.lockOwned(tx, sellerId, id);
      if (current.status !== 'draft' && current.status !== 'rejected') {
        throw new ConflictException(ListingErrorCode.InvalidState);
      }
      if (!(await this.listings.sellerHasProfile(tx, sellerId))) {
        throw new ConflictException('profile.not_found');
      }
      // Step 19: new accounts publish a few listings per day and keep a few live.
      await this.newAccountLimits.assert(tx, sellerId, 'listing', { excludeListingId: id });
      const mediaRows = await this.listings.mediaOf(id, tx);
      await this.assertPublishable(current, mediaRows, now, current);
      const listing = await this.listings.update(tx, id, {
        status: 'pending_review',
        submittedAt: now,
        rejectionReason: null,
      });
      await this.event(tx, ListingOutboxEvent.Submitted, listing, current.status);
      return { listing, mediaRows };
    });
    await this.cache.invalidate(id);
    return toMyListing(result.listing, result.mediaRows, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /**
   * The seller sold the item (met the buyer, or outside Bhavbol): the listing is closed. A reserved
   * listing's reservation is completed in the same transaction (Step 15); the worker closes the
   * other buyers' open negotiations on `listing.sold`. Refused while the listing has an open order
   * (Step 17): the order marks the listing sold itself (Secure Pay when paid, meet in person when
   * completed) and completes the reservation.
   */
  async markSold(sellerId: string, id: string, now = new Date()): Promise<MyListing> {
    return this.transition(
      sellerId,
      id,
      ['active', 'reserved'],
      ListingOutboxEvent.Sold,
      () => ({ status: 'sold', soldAt: now }),
      () => ({}),
      async (tx, current) => {
        if ((await findOpenOrderOfListing(tx, id)) !== undefined) {
          throw new ConflictException(OrderErrorCode.AlreadyOpen);
        }
        if (current.status === 'reserved') {
          await endListingReservation(tx, id, { status: 'completed' });
        }
      },
    );
  }

  /**
   * Puts a sold listing back on sale (Step 17, user decision): only when its latest order ended
   * `refunded` (a refund never relists by itself). Active for a new period; `listing.updated`
   * brings it back into search.
   */
  async relist(sellerId: string, id: string, now = new Date()): Promise<MyListing> {
    const { listingActiveDays } = await this.settings.listingTimings();
    const expiresAt = new Date(now.getTime() + listingActiveDays * DAY_MS);
    return this.transition(
      sellerId,
      id,
      ['sold'],
      ListingOutboxEvent.Updated,
      () => ({ status: 'active', expiresAt, soldAt: null }),
      () => ({ fields: ['status'], reason: 'relisted' }),
      async (tx) => {
        if ((await this.listings.latestOrderStatus(tx, id)) !== 'refunded') {
          throw new ConflictException(OrderErrorCode.RelistNotAllowed);
        }
      },
    );
  }

  /**
   * Starts a new active period: for an expired listing, or an active one that expires within
   * the renew window (so renewing cannot be used to bump a listing every day). Both periods are
   * marketplace settings (admin-editable, Step 20).
   */
  async renew(sellerId: string, id: string, now = new Date()): Promise<MyListing> {
    const { listingActiveDays, listingRenewWindowDays } = await this.settings.listingTimings();
    const expiresAt = new Date(now.getTime() + listingActiveDays * DAY_MS);
    return this.transition(
      sellerId,
      id,
      ['expired', 'active'],
      ListingOutboxEvent.Renewed,
      (current) => {
        if (
          current.status === 'active' &&
          current.expiresAt !== null &&
          current.expiresAt.getTime() - now.getTime() > listingRenewWindowDays * DAY_MS
        ) {
          throw new ConflictException(ListingErrorCode.NotRenewable);
        }
        return { status: 'active', expiresAt };
      },
      () => ({ expiresAt: expiresAt.toISOString() }),
    );
  }

  /**
   * Deletes the listing for the seller. A draft is erased with its photos and video; a published
   * listing is archived (hidden from everyone, kept for orders, chats and reviews). Not while
   * reserved for a buyer.
   */
  async delete(sellerId: string, id: string): Promise<void> {
    await this.limiter.consume('user:listing-write', sellerId, LISTING_WRITE_LIMIT);
    await this.listings.primary.transaction(async (tx) => {
      const current = await this.lockOwned(tx, sellerId, id);
      if (current.status === 'draft') {
        const mediaIds = (await this.listings.mediaOf(id, tx)).map((row) => row.id);
        await this.listings.deleteDraft(tx, id);
        await this.media.markDeleted(tx, mediaIds);
        await this.event(tx, ListingOutboxEvent.DraftDeleted, current, 'draft');
        return;
      }
      if (current.status === 'reserved' || current.status === 'removed') {
        throw new ConflictException(ListingErrorCode.InvalidState);
      }
      const listing = await this.listings.update(tx, id, {
        status: 'archived',
        archivedAt: new Date(),
        rejectionReason: null,
      });
      await this.event(tx, ListingOutboxEvent.Archived, listing, current.status);
    });
    await this.cache.invalidate(id);
  }

  async getMine(sellerId: string, id: string): Promise<MyListing> {
    const listing = await this.listings.findOwned(sellerId, id);
    if (listing === undefined || listing.status === 'archived') {
      throw new NotFoundException(ListingErrorCode.NotFound);
    }
    const mediaRows = await this.listings.mediaOf(id);
    return toMyListing(listing, mediaRows, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  async listMine(sellerId: string, query: MyListingsQuery): Promise<MyListingsPage> {
    let afterId: string | null = null;
    if (query.cursor !== undefined) {
      const decoded = cursorCodec.decode(query.cursor);
      if (decoded === null) {
        throw createValidationException([
          { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
        ]);
      }
      afterId = decoded.id;
    }
    const rows = await this.listings.listMine(sellerId, {
      status: query.status,
      afterId,
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => toMyListingSummary(row, this.env.MEDIA_PUBLIC_BASE_URL)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? cursorCodec.encode({ id: last.listing.id })
          : null,
    };
  }

  // ---- Buyers ----------------------------------------------------------------------------------

  /**
   * The public listing page (active, reserved or sold listings of active sellers; 404 otherwise),
   * from the Redis cache when possible. Counts the view, unless the seller is looking.
   */
  async getPublic(
    id: string,
    query: PublicListingQuery,
    viewer: ListingViewer,
  ): Promise<PublicListing> {
    let listing = await this.cache.get(id);
    if (listing === undefined) {
      const record = await this.listings.findPublic(id);
      listing =
        record === undefined ? undefined : toPublicListing(record, this.env.MEDIA_PUBLIC_BASE_URL);
      if (listing === undefined) throw new NotFoundException(ListingErrorCode.NotFound);
      await this.cache.set(listing);
    }
    if (viewer.userId !== listing.seller.id) {
      await this.cache.countView(id, viewerHash(viewer));
    }
    return {
      ...listing,
      distanceKm:
        query.lat === undefined || query.lng === undefined
          ? null
          : distanceKm({ lat: query.lat, lng: query.lng }, listing.approxLocation),
    };
  }

  /**
   * Drops the cached public pages of the seller's listings (they show the seller's name and photo).
   * Call after a profile change committed.
   */
  async forgetSellerListings(sellerId: string): Promise<void> {
    await this.forgetCached(await this.listings.publicIdsOf(sellerId));
  }

  // ---- Account deletion --------------------------------------------------------------------------

  /**
   * Ends every listing of a seller whose account is being deleted, in the deletion's transaction:
   * drafts are erased, published listings archived. The caller deletes the seller's media.
   * A reserved listing's reservation is cancelled (by the seller); the worker closes the open
   * negotiations and tells their buyers on `listing.archived`.
   */
  async endAllOfSeller(tx: Tx, sellerId: string): Promise<string[]> {
    const ended: string[] = [];
    for (const draft of await this.listings.lockDraftsOf(tx, sellerId)) {
      await this.listings.deleteDraft(tx, draft.id);
      await this.event(tx, ListingOutboxEvent.DraftDeleted, draft, 'draft');
      ended.push(draft.id);
    }
    const now = new Date();
    for (const current of await this.listings.lockOpenPublishedOf(tx, sellerId)) {
      if (current.status === 'reserved') {
        await endListingReservation(tx, current.id, { status: 'cancelled', cancelledBy: 'seller' });
      }
      const listing = await this.listings.update(tx, current.id, {
        status: 'archived',
        archivedAt: now,
        rejectionReason: null,
      });
      await this.event(tx, ListingOutboxEvent.Archived, listing, current.status, {
        reason: 'account_deleted',
      });
      ended.push(current.id);
    }
    return ended;
  }

  /** Call after the account deletion committed. */
  async forgetCached(ids: readonly string[]): Promise<void> {
    await Promise.all(ids.map((id) => this.cache.invalidate(id)));
  }

  // ---- Internals -------------------------------------------------------------------------------

  private async lockOwned(tx: Tx, sellerId: string, id: string): Promise<Listing> {
    const listing = await this.listings.lockOwned(tx, sellerId, id);
    // Deleted (archived) listings and other sellers' listings do not exist for this seller.
    if (listing === undefined || listing.status === 'archived') {
      throw new NotFoundException(ListingErrorCode.NotFound);
    }
    return listing;
  }

  /** A simple status change of the seller's listing. */
  private async transition(
    sellerId: string,
    id: string,
    from: readonly Listing['status'][],
    eventType: ListingOutboxEventType,
    change: (current: Listing) => Parameters<ListingsRepository['update']>[2],
    extra: (listing: Listing) => Record<string, unknown> = () => ({}),
    /** Other writes of the change, before the listing row is updated (same transaction). */
    before: (tx: Tx, current: Listing) => Promise<void> = () => Promise.resolve(),
  ): Promise<MyListing> {
    await this.limiter.consume('user:listing-write', sellerId, LISTING_WRITE_LIMIT);
    const result = await this.listings.primary.transaction(async (tx) => {
      const current = await this.lockOwned(tx, sellerId, id);
      if (!from.includes(current.status)) {
        throw new ConflictException(ListingErrorCode.InvalidState);
      }
      await before(tx, current);
      const listing = await this.listings.update(tx, id, change(current));
      await this.event(tx, eventType, listing, current.status, extra(listing));
      return { listing, mediaRows: await this.listings.mediaOf(id, tx) };
    });
    await this.cache.invalidate(id);
    return toMyListing(result.listing, result.mediaRows, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /**
   * The content columns a write changes (left-out fields keep their value). Category details are
   * checked against the category (partially for an incomplete listing).
   */
  private async content(
    current: Listing | null,
    input: WriteListingRequest,
    now: Date,
    lenient: boolean,
  ): Promise<Partial<ListingContent>> {
    const content: Partial<ListingContent> = {};
    if (input.categoryId !== undefined)
      content.categoryId = input.categoryId?.toLowerCase() ?? null;
    if (input.title !== undefined) content.title = input.title;
    if (input.description !== undefined) content.description = input.description;
    if (input.condition !== undefined) content.condition = input.condition;
    if (input.purchaseYear !== undefined) content.purchaseYear = input.purchaseYear;
    if (input.reasonForSelling !== undefined) content.reasonForSelling = input.reasonForSelling;
    if (input.pricePaise !== undefined) content.pricePaise = input.pricePaise;
    if (input.openToOffers !== undefined) content.openToOffers = input.openToOffers;
    if (input.minPricePaise !== undefined) content.minPricePaise = input.minPricePaise;
    if (input.location !== undefined) content.location = input.location;
    if (input.locality !== undefined) content.locality = input.locality;

    // Details belong to a category: check them whenever either changes.
    if (input.details !== undefined || input.categoryId !== undefined) {
      const categoryId =
        content.categoryId !== undefined ? content.categoryId : (current?.categoryId ?? null);
      const details = input.details ?? current?.details ?? {};
      if (categoryId === null) {
        if (Object.keys(details).length > 0) {
          throw createValidationException([
            { message: ValidationMessage.ListingCategoryRequired, path: ['categoryId'] },
          ]);
        }
        content.details = {};
      } else {
        const validated = await this.categories.validateListingDetails(categoryId, details, now, {
          partial: lenient,
          // Step 20: values of options deprecated since the listing saved them stay valid.
          ...(current !== null && current.categoryId === categoryId
            ? { previous: current.details }
            : {}),
        });
        content.details = { ...validated.details } as ListingContent['details'];
      }
    }
    return content;
  }

  /** The hidden minimum price may not be above the asking price (both may change separately). */
  private checkPrices(listing: Pick<Listing, 'pricePaise' | 'minPricePaise'>): void {
    if (
      listing.pricePaise !== null &&
      listing.minPricePaise !== null &&
      listing.minPricePaise > listing.pricePaise
    ) {
      throw createValidationException([
        { message: ValidationMessage.ListingMinPriceAbovePrice, path: ['minPricePaise'] },
      ]);
    }
  }

  /**
   * Links the photos and video given in the request (left out: unchanged) and returns the
   * listing's media in display order. Each item must be the seller's own, of the right kind, not
   * failed or deleted, and not used by another listing. Photos and videos taken off the listing
   * are deleted (their files are removed by the worker).
   */
  private async attachMedia(
    tx: Tx,
    listing: Listing,
    currentMedia: readonly MediaRow[],
    input: WriteListingRequest,
    lenient: boolean,
  ): Promise<MediaRow[]> {
    if (input.photoIds === undefined && input.videoId === undefined) return [...currentMedia];
    const currentPhotos = currentMedia.filter((row) => row.purpose === 'listing_photo');
    const currentVideo = currentMedia.find((row) => row.purpose === 'listing_video');
    const photoIds = (input.photoIds ?? currentPhotos.map((row) => row.id)).map((id) =>
      id.toLowerCase(),
    );
    const videoId =
      input.videoId !== undefined
        ? (input.videoId?.toLowerCase() ?? null)
        : (currentVideo?.id ?? null);

    const wanted = videoId === null ? photoIds : [...photoIds, videoId];
    const found = new Map(
      (await this.listings.lockSellerMedia(tx, listing.sellerId, wanted)).map((row) => [
        row.media.id,
        row,
      ]),
    );
    const issues: SchemaIssue[] = [];
    const check = (id: string, purpose: MediaRow['purpose'], path: (string | number)[]) => {
      const entry = found.get(id);
      if (
        entry === undefined ||
        entry.media.purpose !== purpose ||
        entry.media.status === 'failed' ||
        entry.media.status === 'deleted' ||
        (entry.linkedListingId !== null && entry.linkedListingId !== listing.id)
      ) {
        issues.push({ message: ValidationMessage.ListingMediaUnavailable, path });
      } else if (!lenient && entry.media.status !== 'ready') {
        issues.push({ message: ValidationMessage.ListingMediaNotReady, path });
      }
    };
    photoIds.forEach((id, index) => {
      check(id, 'listing_photo', ['photoIds', index]);
    });
    if (videoId !== null) check(videoId, 'listing_video', ['videoId']);
    if (issues.length > 0) throw createValidationException(issues);

    await this.listings.replaceMedia(tx, listing.id, wanted);
    const removed = currentMedia.filter((row) => !wanted.includes(row.id)).map((row) => row.id);
    await this.media.markDeleted(tx, removed);
    return wanted.flatMap((id) => {
      const entry = found.get(id);
      return entry === undefined ? [] : [entry.media];
    });
  }

  /**
   * Everything a listing needs to be seen by buyers: required fields, category details in full,
   * 3–10 processed photos and a processed video. Problems are a 400 validation error.
   */
  private async assertPublishable(
    listing: Listing,
    mediaRows: readonly MediaRow[],
    now: Date,
    stored: Listing,
  ): Promise<void> {
    const photos = mediaRows.filter((row) => row.purpose === 'listing_photo');
    const video = mediaRows.find((row) => row.purpose === 'listing_video');
    const result = listingPublishRequirementsSchema.safeParse({
      categoryId: listing.categoryId,
      title: listing.title,
      description: listing.description,
      condition: listing.condition,
      pricePaise: listing.pricePaise,
      minPricePaise: listing.minPricePaise,
      location: listing.location,
      photoIds: photos.map((row) => row.id),
      videoId: video?.id ?? null,
    });
    const issues: SchemaIssue[] = result.success ? [] : result.error.issues;
    mediaRows.forEach((row) => {
      if (row.status !== 'ready') {
        const path =
          row.purpose === 'listing_video' ? ['videoId'] : ['photoIds', photos.indexOf(row)];
        issues.push({ message: ValidationMessage.ListingMediaNotReady, path });
      }
    });
    if (issues.length > 0) throw createValidationException(issues);
    if (listing.categoryId !== null) {
      await this.categories.validateListingDetails(listing.categoryId, listing.details, now, {
        // Step 20: values of options deprecated since the listing saved them stay valid.
        ...(stored.categoryId === listing.categoryId ? { previous: stored.details } : {}),
      });
    }
  }

  private async event(
    tx: Tx,
    type: ListingOutboxEventType,
    listing: Pick<Listing, 'id' | 'sellerId' | 'status'>,
    previousStatus: Listing['status'] | null,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await enqueueListingEvent(tx, type, listing, previousStatus, extra);
  }
}

/** Identifies a viewer without storing who they are: the user ID, or IP + user agent, hashed. */
function viewerHash(viewer: ListingViewer): string {
  const subject =
    viewer.userId === undefined
      ? `a:${viewer.meta.ip}|${viewer.meta.userAgent ?? ''}`
      : `u:${viewer.userId}`;
  return createHash('sha256').update(subject).digest('hex').slice(0, 32);
}
