import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  categories,
  type Database,
  eq,
  type Listing,
  listingMedia,
  listings,
  lte,
  media,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';
import type { ReviewCategory, ReviewSubject } from './listing-review.js';

/** Listing rows as the worker changes them (moderation, expiry, view counts). */
@Injectable()
export class ListingsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** A listing as it is now, without a lock (moderation reads a revision first). */
  async find(id: string): Promise<Listing | undefined> {
    const [listing] = await this.database.primary
      .select()
      .from(listings)
      .where(eq(listings.id, id));
    return listing;
  }

  /** Locks a listing row. Undefined if the listing is gone. */
  async lock(tx: Tx, id: string): Promise<Listing | undefined> {
    const [listing] = await tx.select().from(listings).where(eq(listings.id, id)).for('update');
    return listing;
  }

  /** Locks a listing and reads what moderation checks. Undefined if the listing is gone. */
  async lockForReview(tx: Tx, id: string): Promise<ReviewSubject | undefined> {
    const [listing] = await tx.select().from(listings).where(eq(listings.id, id)).for('update');
    if (listing === undefined) return undefined;

    const [seller] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, listing.sellerId));
    const mediaRows = await tx
      .select({
        id: media.id,
        ownerId: media.ownerId,
        purpose: media.purpose,
        status: media.status,
      })
      .from(listingMedia)
      .innerJoin(media, eq(media.id, listingMedia.mediaId))
      .where(eq(listingMedia.listingId, id))
      .orderBy(asc(listingMedia.position));
    return {
      listing,
      sellerStatus: seller?.status,
      category:
        listing.categoryId === null ? undefined : await this.category(tx, listing.categoryId),
      media: mediaRows,
    };
  }

  async update(tx: Tx, id: string, values: Partial<Listing>): Promise<Listing> {
    const [row] = await tx.update(listings).set(values).where(eq(listings.id, id)).returning();
    if (row === undefined) throw new Error(`Listing ${id} disappeared while locked`);
    return row;
  }

  /**
   * Locks up to `limit` active listings whose time ran out (skipping rows another transaction
   * holds, e.g. a seller renewing right now: the next sweep sees them again).
   */
  lockDueToExpire(tx: Tx, now: Date, limit: number): Promise<Listing[]> {
    return tx
      .select()
      .from(listings)
      .where(and(eq(listings.status, 'active'), lte(listings.expiresAt, now)))
      .orderBy(asc(listings.expiresAt))
      .limit(limit)
      .for('update', { skipLocked: true });
  }

  /**
   * Listings waiting for review since before `submittedBefore` (their moderation job was lost or
   * gave up), oldest first. Listings with an open moderator case (Step 19: held for review, or
   * hidden by reports) wait for the moderator instead.
   */
  async stuckInReview(submittedBefore: Date, limit: number): Promise<string[]> {
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(
        and(
          eq(listings.status, 'pending_review'),
          lte(listings.submittedAt, submittedBefore),
          sql`NOT EXISTS (
            SELECT 1 FROM moderation_cases c
            WHERE c.listing_id = ${listings.id} AND c.status = 'open')`,
        ),
      )
      .orderBy(asc(listings.submittedAt))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /** Adds buffered views to the listings in one statement. Listings that are gone are skipped. */
  async addViews(counts: readonly (readonly [string, number])[]): Promise<void> {
    if (counts.length === 0) return;
    const rows = sql.join(
      counts.map(([id, count]) => sql`(${id}::uuid, ${count}::bigint)`),
      sql`, `,
    );
    await this.database.primary.execute(sql`
      UPDATE ${listings} AS l
      SET view_count = l.view_count + v.views
      FROM (VALUES ${rows}) AS v(id, views)
      WHERE l.id = v.id`);
  }

  private async category(tx: Tx, id: string): Promise<ReviewCategory | undefined> {
    const [row] = await tx
      .select({
        isActive: categories.isActive,
        attributeSchema: categories.attributeSchema,
        parentId: categories.parentId,
        hasActiveChildren: sql<boolean>`EXISTS (
          SELECT 1 FROM ${categories} AS child
          WHERE child.parent_id = ${categories.id} AND child.is_active)`,
      })
      .from(categories)
      .where(eq(categories.id, id));
    if (row === undefined) return undefined;
    let parent: ReviewCategory['parent'] = null;
    if (row.parentId !== null) {
      const [parentRow] = await tx
        .select({ isActive: categories.isActive, attributeSchema: categories.attributeSchema })
        .from(categories)
        .where(eq(categories.id, row.parentId));
      parent = parentRow ?? { isActive: false, attributeSchema: [] };
    }
    return {
      isActive: row.isActive,
      attributeSchema: row.attributeSchema,
      hasActiveChildren: row.hasActiveChildren,
      parent,
    };
  }
}
