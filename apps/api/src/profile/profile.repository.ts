import { Inject, Injectable } from '@nestjs/common';
import {
  type Database,
  eq,
  media,
  type Media,
  type Profile,
  profiles,
  sql,
  type Tx,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

export interface ProfileValues {
  readonly displayName: string;
  readonly defaultLocation: { lat: number; lng: number } | null;
  readonly defaultLocality: string | null;
  readonly preferredLanguage: string;
  readonly avatarMediaId: string | null;
}

export interface ProfileWithAvatar {
  readonly profile: Profile;
  readonly avatar: Media | null;
}

@Injectable()
export class ProfileRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /** The profile and its photo. The owner reads their own writes: primary, not the replica. */
  async find(
    userId: string,
    executor: Database['primary'] | Tx = this.database.primary,
  ): Promise<ProfileWithAvatar | undefined> {
    const [row] = await executor
      .select({ profile: profiles, avatar: media })
      .from(profiles)
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .where(eq(profiles.userId, userId));
    return row;
  }

  async lock(tx: Tx, userId: string): Promise<Profile | undefined> {
    const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).for('update');
    return row;
  }

  async upsert(tx: Tx, userId: string, values: ProfileValues): Promise<void> {
    await tx
      .insert(profiles)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: profiles.userId, set: { ...values, updatedAt: sql`now()` } });
  }
}
