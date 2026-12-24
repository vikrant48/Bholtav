import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  eq,
  listings,
  media,
  type Media,
  profiles,
  sellerPayoutAccounts,
  sql,
  users,
  userTrust,
  type UserTrustRow,
} from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { DATABASE } from '../database/database.module.js';

/** Everything a public profile shows, read in one go (never contact details or locations). */
export interface PublicProfileRecord {
  readonly id: string;
  readonly status: AccountStatus;
  readonly createdAt: Date;
  readonly phoneVerified: boolean;
  /** Secure Pay KYC done (payout account `activated`). */
  readonly idVerified: boolean;
  /** Null: no profile set up yet. */
  readonly displayName: string | null;
  readonly locality: string | null;
  readonly avatar: Media | null;
  readonly trust: UserTrustRow | null;
}

/** What `GET /v1/me/trust` needs besides the stored score. */
export interface OwnTrustRecord {
  readonly createdAt: Date;
  readonly phoneVerified: boolean;
  readonly emailVerified: boolean;
  readonly idVerified: boolean;
  readonly trust: UserTrustRow | null;
}

/** Public profiles and Trust Scores (Step 18). `user_trust` is written by the worker only. */
@Injectable()
export class PublicProfilesRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async findPublicProfile(userId: string): Promise<PublicProfileRecord | undefined> {
    const [row] = await this.database.primary
      .select({
        id: users.id,
        status: users.status,
        createdAt: users.createdAt,
        phoneVerified: sql<boolean>`${users.phoneVerifiedAt} IS NOT NULL`,
        idVerified: sql<boolean>`COALESCE(${sellerPayoutAccounts.status} = 'activated', false)`,
        displayName: profiles.displayName,
        locality: profiles.defaultLocality,
        avatar: media,
        trust: userTrust,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .leftJoin(userTrust, eq(userTrust.userId, users.id))
      .leftJoin(sellerPayoutAccounts, eq(sellerPayoutAccounts.userId, users.id))
      .where(eq(users.id, userId));
    return row;
  }

  /** The user's live (`active`) listings. */
  async countActiveListings(userId: string): Promise<number> {
    const [row] = await this.database.primary
      .select({ value: count() })
      .from(listings)
      .where(and(eq(listings.sellerId, userId), eq(listings.status, 'active')));
    return row?.value ?? 0;
  }

  async findOwnTrust(userId: string): Promise<OwnTrustRecord | undefined> {
    const [row] = await this.database.primary
      .select({
        createdAt: users.createdAt,
        phoneVerified: sql<boolean>`${users.phoneVerifiedAt} IS NOT NULL`,
        emailVerified: sql<boolean>`${users.emailVerifiedAt} IS NOT NULL`,
        idVerified: sql<boolean>`COALESCE(${sellerPayoutAccounts.status} = 'activated', false)`,
        trust: userTrust,
      })
      .from(users)
      .leftJoin(userTrust, eq(userTrust.userId, users.id))
      .leftJoin(sellerPayoutAccounts, eq(sellerPayoutAccounts.userId, users.id))
      .where(eq(users.id, userId));
    return row;
  }
}
