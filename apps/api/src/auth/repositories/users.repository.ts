import { Inject, Injectable } from '@nestjs/common';
import {
  type Database,
  type Db,
  eq,
  profiles,
  sql,
  type Tx,
  type User,
  users,
  userTrust,
} from '@bholtav/db';
import { DATABASE } from '../../database/database.module.js';

type Executor = Db | Tx;

/** Sign-in identifiers that can each find an account. */
export type IdentityColumn = 'phone' | 'email' | 'googleSubject' | 'appleSubject';

/** The signed-in user's own account data (AuthUser), straight from the database. */
export interface AccountRow {
  readonly id: string;
  readonly role: User['role'];
  readonly status: User['status'];
  readonly phone: string | null;
  readonly email: string | null;
  readonly emailVerifiedAt: Date | null;
  readonly hasPassword: boolean;
  readonly profileComplete: boolean;
  readonly createdAt: Date;
}

@Injectable()
export class UsersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** Locks and returns the account with this identifier, if any. */
  async findBy(tx: Tx, column: IdentityColumn, value: string): Promise<User | undefined> {
    const [user] = await tx.select().from(users).where(eq(users[column], value)).for('update');
    return user;
  }

  /** The account using this email address, for "Forgot password?" (no lock: nothing changes). */
  async findPasswordResetTarget(
    email: string,
  ): Promise<Pick<User, 'id' | 'status' | 'passwordHash'> | undefined> {
    const [row] = await this.database.primary
      .select({ id: users.id, status: users.status, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email));
    return row;
  }

  /** Where and in which language to email the user (null email: the account has none). */
  async emailContact(id: string): Promise<{ email: string | null; language: string } | undefined> {
    const [row] = await this.database.primary
      .select({ email: users.email, language: profiles.preferredLanguage })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, id));
    return row === undefined ? undefined : { email: row.email, language: row.language ?? 'en' };
  }

  async lockById(tx: Tx, id: string): Promise<User | undefined> {
    const [user] = await tx.select().from(users).where(eq(users.id, id)).for('update');
    return user;
  }

  /**
   * Creates an account unless the unique identifier is already taken (concurrent first sign-in):
   * returns undefined then, and the caller looks the account up again.
   */
  async insert(tx: Tx, values: typeof users.$inferInsert): Promise<User | undefined> {
    const [user] = await tx.insert(users).values(values).onConflictDoNothing().returning();
    return user;
  }

  async update(
    tx: Executor,
    id: string,
    values: Partial<typeof users.$inferInsert>,
  ): Promise<void> {
    await tx.update(users).set(values).where(eq(users.id, id));
  }

  async account(
    id: string,
    executor: Executor = this.database.primary,
  ): Promise<AccountRow | undefined> {
    const [row] = await executor
      .select({
        id: users.id,
        role: users.role,
        status: users.status,
        phone: users.phone,
        email: users.email,
        emailVerifiedAt: users.emailVerifiedAt,
        hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
        profileComplete: sql<boolean>`${profiles.userId} IS NOT NULL`,
        createdAt: users.createdAt,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, id));
    return row;
  }

  /**
   * Account deletion (DPDP): removes the profile and every personal identifier; the row stays,
   * with status `deleted`, so references (orders, reviews, audit logs) remain consistent.
   * Step 18: reviews the user wrote stay (shown from a deleted user); their Trust Score row is
   * removed (it would only cascade if the users row were deleted, and it never is).
   */
  async anonymise(tx: Tx, id: string): Promise<void> {
    await tx.delete(profiles).where(eq(profiles.userId, id));
    await tx.delete(userTrust).where(eq(userTrust.userId, id));
    await tx
      .update(users)
      .set({
        status: 'deleted',
        deletedAt: sql`now()`,
        phone: null,
        phoneVerifiedAt: null,
        email: null,
        emailVerifiedAt: null,
        passwordHash: null,
        googleSubject: null,
        appleSubject: null,
      })
      .where(eq(users.id, id));
  }
}
