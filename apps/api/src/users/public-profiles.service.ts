import { Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { publicMediaUrl } from '@bholtav/db';
import {
  AuthErrorCode,
  memberSinceMonth,
  type MyTrust,
  type PublicProfile,
  UserProfileErrorCode,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { PublicProfileCache } from './public-profile.cache.js';
import {
  type PublicProfileRecord,
  PublicProfilesRepository,
} from './public-profiles.repository.js';
import { toMyTrust, trustSummaryOf } from './trust.view.js';

/**
 * A public profile, or undefined when it must not be shown (unknown, deleted or suspended account,
 * or no profile set up). Built field by field: never the phone number, email address or a
 * location (only the locality text the user chose), never the points per part of the score.
 */
export function toPublicProfile(
  record: PublicProfileRecord,
  activeListingsCount: number,
  publicBaseUrl: string,
): PublicProfile | undefined {
  if (record.status !== 'active' || record.displayName === null) return undefined;
  const thumb = record.avatar?.status === 'ready' ? record.avatar.variants?.medium : undefined;
  return {
    id: record.id,
    displayName: record.displayName,
    avatarUrl: thumb === undefined ? null : publicMediaUrl(publicBaseUrl, thumb.key),
    memberSince: memberSinceMonth(record.createdAt),
    city: record.locality,
    trust: trustSummaryOf(record.trust, {
      phoneVerified: record.phoneVerified,
      idVerified: record.idVerified,
    }),
    activeListingsCount,
  };
}

/** Public profiles and the caller's own Trust Score (Step 18). */
@Injectable()
export class PublicProfilesService {
  constructor(
    private readonly profiles: PublicProfilesRepository,
    private readonly cache: PublicProfileCache,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** `GET /v1/users/{id}/profile` (public): cached; 404 for deleted or suspended accounts. */
  async get(userId: string): Promise<PublicProfile> {
    const cached = await this.cache.get(userId);
    if (cached !== undefined) return cached;
    const record = await this.profiles.findPublicProfile(userId);
    const profile =
      record === undefined
        ? undefined
        : toPublicProfile(
            record,
            await this.profiles.countActiveListings(userId),
            this.env.MEDIA_PUBLIC_BASE_URL,
          );
    if (profile === undefined) throw new NotFoundException(UserProfileErrorCode.NotFound);
    await this.cache.set(profile);
    return profile;
  }

  /** `GET /v1/me/trust` (owner only): summary, score, points per part and hints. */
  async mine(userId: string): Promise<MyTrust> {
    const record = await this.profiles.findOwnTrust(userId);
    if (record === undefined) throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
    return toMyTrust(
      record.trust,
      {
        phoneVerified: record.phoneVerified,
        emailVerified: record.emailVerified,
        idVerified: record.idVerified,
        accountCreatedAt: record.createdAt,
      },
      new Date(),
    );
  }
}
