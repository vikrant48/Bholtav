import { Inject, Injectable } from '@nestjs/common';
import { type Database, eq, profiles } from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** The little search needs from PostgreSQL (results come from OpenSearch). */
@Injectable()
export class SearchRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** The user's saved default location (private: used only to build their own feed). */
  async defaultLocation(userId: string): Promise<{ lat: number; lng: number } | undefined> {
    const [row] = await this.database.replica
      .select({ location: profiles.defaultLocation })
      .from(profiles)
      .where(eq(profiles.userId, userId));
    return row?.location ?? undefined;
  }
}
