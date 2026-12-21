import { eq, type Tx, users } from '@bholtav/db';

/**
 * Locks the user's account row for this transaction and tells whether the account is active.
 *
 * - `no key update` serialises the user's own writes that check a per-user limit (e.g. at most
 *   500 favourites) and orders them against account deletion, which locks the same row.
 * - `key share` only orders the write against account deletion (a row is either written first, and
 *   removed by the deletion, or refused).
 */
export async function lockActiveUser(
  tx: Tx,
  userId: string,
  strength: 'no key update' | 'key share',
): Promise<boolean> {
  const [row] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for(strength);
  return row?.status === 'active';
}
