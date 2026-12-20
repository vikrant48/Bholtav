import { Inject, Injectable } from '@nestjs/common';
import { type Database, eq, type Profile, profiles, sql } from '@bholtav/db';
import type { UpdateProfileRequest } from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';

@Injectable()
export class ProfileRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async find(userId: string): Promise<Profile | undefined> {
    // The owner reads their own writes: primary, not the replica.
    const [row] = await this.database.primary
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId));
    return row;
  }

  async upsert(userId: string, input: UpdateProfileRequest): Promise<Profile> {
    const values = {
      displayName: input.displayName,
      defaultLocation: input.defaultLocation,
      defaultLocality: input.defaultLocality === '' ? null : input.defaultLocality,
      preferredLanguage: input.preferredLanguage,
    };
    const [row] = await this.database.primary
      .insert(profiles)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: profiles.userId, set: { ...values, updatedAt: sql`now()` } })
      .returning();
    if (row === undefined) throw new Error('Profile upsert returned no row');
    return row;
  }
}
