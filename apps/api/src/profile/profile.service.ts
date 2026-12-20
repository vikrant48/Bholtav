import { Injectable, NotFoundException } from '@nestjs/common';
import type { Profile } from '@bholtav/db';
import {
  DEFAULT_LANGUAGE,
  type MyProfile,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
  type UpdateProfileRequest,
} from '@bholtav/validation';
import { ProfileRepository } from './profile.repository.js';

/** `message` of the 404 when the profile has not been set up yet. */
export const PROFILE_NOT_FOUND = 'profile.not_found';

function toLanguage(value: string): SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value)
    ? (value as SupportedLanguage)
    : DEFAULT_LANGUAGE;
}

export function toMyProfile(row: Profile): MyProfile {
  return {
    displayName: row.displayName,
    avatarKey: row.avatarKey,
    defaultLocation: row.defaultLocation,
    defaultLocality: row.defaultLocality,
    preferredLanguage: toLanguage(row.preferredLanguage),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The signed-in user's own profile: set up after the first sign-in, edited later. */
@Injectable()
export class ProfileService {
  constructor(private readonly profiles: ProfileRepository) {}

  async get(userId: string): Promise<MyProfile> {
    const row = await this.profiles.find(userId);
    if (row === undefined) throw new NotFoundException(PROFILE_NOT_FOUND);
    return toMyProfile(row);
  }

  async update(userId: string, input: UpdateProfileRequest): Promise<MyProfile> {
    return toMyProfile(await this.profiles.upsert(userId, input));
  }
}
