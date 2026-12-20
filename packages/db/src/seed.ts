import { sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { profiles } from './schema/profiles.js';
import { users } from './schema/users.js';
import type { GeoPoint } from './geo.js';

interface SeedAccount {
  readonly phone: string;
  readonly email: string;
  readonly role: 'user' | 'moderator' | 'admin';
  readonly displayName: string;
  readonly locality: string;
  readonly location: GeoPoint;
  readonly language: 'en' | 'hi';
}

/**
 * Local development accounts. Email addresses use the reserved `.test` domain.
 *
 * TODO(Step 4 – Auth): these +91 60000 0000x numbers are valid-looking and may belong to real
 * people. Outside production the SMS provider must log OTPs instead of sending them.
 */
export const SEED_ACCOUNTS: readonly SeedAccount[] = [
  {
    phone: '+916000000001',
    email: 'admin@bholtav.test',
    role: 'admin',
    displayName: 'Bholtav Admin',
    locality: 'Connaught Place, New Delhi',
    location: { lat: 28.6315, lng: 77.2167 },
    language: 'en',
  },
  {
    phone: '+916000000002',
    email: 'moderator@bholtav.test',
    role: 'moderator',
    displayName: 'Bholtav Moderator',
    locality: 'Koramangala, Bengaluru',
    location: { lat: 12.9352, lng: 77.6245 },
    language: 'en',
  },
  {
    phone: '+916000000003',
    email: 'priya@bholtav.test',
    role: 'user',
    displayName: 'Priya Sharma',
    locality: 'Andheri West, Mumbai',
    location: { lat: 19.1364, lng: 72.8296 },
    language: 'en',
  },
  {
    phone: '+916000000004',
    email: 'rahul@bholtav.test',
    role: 'user',
    displayName: 'राहुल वर्मा',
    locality: 'Hazratganj, Lucknow',
    location: { lat: 26.8467, lng: 80.9462 },
    language: 'hi',
  },
];

/**
 * Inserts the development accounts and their profiles. Idempotent: running it again updates them.
 * Refuses to run in production.
 */
export async function seedDevelopmentData(db: Db, nodeEnv: string | undefined): Promise<number> {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to seed development data with NODE_ENV=production.');
  }
  await db.transaction(async (tx) => {
    for (const account of SEED_ACCOUNTS) {
      const [user] = await tx
        .insert(users)
        .values({
          phone: account.phone,
          phoneVerifiedAt: sql`now()`,
          email: account.email,
          emailVerifiedAt: sql`now()`,
          role: account.role,
        })
        .onConflictDoUpdate({
          target: users.phone,
          set: { email: account.email, role: account.role, status: 'active', deletedAt: null },
        })
        .returning({ id: users.id });
      if (user === undefined) throw new Error(`seed: no row for ${account.phone}`);
      await tx
        .insert(profiles)
        .values({
          userId: user.id,
          displayName: account.displayName,
          defaultLocation: account.location,
          defaultLocality: account.locality,
          preferredLanguage: account.language,
        })
        .onConflictDoUpdate({
          target: profiles.userId,
          set: {
            displayName: account.displayName,
            defaultLocation: account.location,
            defaultLocality: account.locality,
            preferredLanguage: account.language,
          },
        });
    }
  });
  return SEED_ACCOUNTS.length;
}
