import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { publicMediaUrl } from '@bholtav/db';
import {
  DEFAULT_LANGUAGE,
  MediaErrorCode,
  type MyProfile,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
  type UpdateProfileRequest,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { ListingsService } from '../listings/listings.service.js';
import { MediaRepository } from '../media/media.repository.js';
import { PublicProfileCache } from '../users/public-profile.cache.js';
import { ProfileRepository, type ProfileWithAvatar } from './profile.repository.js';

/** `message` of the 404 when the profile has not been set up yet. */
export const PROFILE_NOT_FOUND = 'profile.not_found';

function toLanguage(value: string): SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value)
    ? (value as SupportedLanguage)
    : DEFAULT_LANGUAGE;
}

export function toMyProfile(
  { profile, avatar }: ProfileWithAvatar,
  publicBaseUrl: string,
): MyProfile {
  const variants = avatar?.status === 'ready' ? avatar.variants : null;
  return {
    displayName: profile.displayName,
    avatar:
      avatar !== null && variants !== null
        ? {
            mediaId: avatar.id,
            thumbUrl: publicMediaUrl(publicBaseUrl, variants.thumb.key),
            mediumUrl: publicMediaUrl(publicBaseUrl, variants.medium.key),
            largeUrl: publicMediaUrl(publicBaseUrl, variants.large.key),
          }
        : null,
    defaultLocation: profile.defaultLocation,
    defaultLocality: profile.defaultLocality,
    preferredLanguage: toLanguage(profile.preferredLanguage),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

/** The signed-in user's own profile: set up after the first sign-in, edited later. */
@Injectable()
export class ProfileService {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly media: MediaRepository,
    private readonly listings: ListingsService,
    private readonly publicProfiles: PublicProfileCache,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get(userId: string): Promise<MyProfile> {
    const row = await this.profiles.find(userId);
    if (row === undefined) throw new NotFoundException(PROFILE_NOT_FOUND);
    return toMyProfile(row, this.env.MEDIA_PUBLIC_BASE_URL);
  }

  /**
   * Saves the profile. A new photo must be the user's own processed avatar upload; the photo it
   * replaces (or removes) is deleted.
   */
  async update(userId: string, input: UpdateProfileRequest): Promise<MyProfile> {
    const saved = await this.profiles.primary.transaction(async (tx) => {
      const current = await this.profiles.lock(tx, userId);
      let avatarMediaId = current?.avatarMediaId ?? null;
      if (input.avatarMediaId !== undefined) {
        if (input.avatarMediaId !== null) {
          const photo = await this.media.lockOwned(tx, userId, input.avatarMediaId);
          if (photo?.purpose !== 'avatar' || photo.status !== 'ready') {
            throw new BadRequestException(MediaErrorCode.NotFound);
          }
        }
        avatarMediaId = input.avatarMediaId;
      }
      await this.profiles.upsert(tx, userId, {
        displayName: input.displayName,
        defaultLocation: input.defaultLocation,
        defaultLocality: input.defaultLocality === '' ? null : input.defaultLocality,
        preferredLanguage: input.preferredLanguage,
        avatarMediaId,
      });
      const replaced = current?.avatarMediaId ?? null;
      if (replaced !== null && replaced !== avatarMediaId)
        await this.media.markDeleted(tx, [replaced]);
      return this.profiles.find(userId, tx);
    });
    if (saved === undefined) throw new Error('Profile upsert returned no row');
    // The seller's public listing pages show the name and photo: drop their cached copies.
    await this.listings.forgetSellerListings(userId);
    // Step 18: the public profile shows them too.
    await this.publicProfiles.invalidate(userId);
    return toMyProfile(saved, this.env.MEDIA_PUBLIC_BASE_URL);
  }
}
