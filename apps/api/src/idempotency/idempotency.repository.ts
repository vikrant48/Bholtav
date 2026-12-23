import { Injectable } from '@nestjs/common';
import { and, eq, idempotencyKeys, lte, sql, type Tx } from '@bholtav/db';

/** What claiming a key found. */
export type IdempotencyClaim =
  /** First use (or the old use expired): run the operation, then `complete` in the same tx. */
  | { readonly kind: 'new' }
  /** A completed earlier request with the same key and the same request: answer as before. */
  | { readonly kind: 'replay'; readonly status: number; readonly body: unknown }
  /** The same key was used for a different request. */
  | { readonly kind: 'mismatch' };

export interface IdempotencyKeyInput {
  readonly userId: string;
  /** The operation, e.g. `chat.send_message`. */
  readonly scope: string;
  readonly key: string;
  /** `hashRequest(...)` of this request. */
  readonly requestHash: string;
  /** How long a completed key is kept (retries after that run the operation again). */
  readonly ttlSeconds: number;
}

/**
 * Idempotency keys (brief §4, table `idempotency_keys`), for operations that run in ONE database
 * transaction: claim the key, do the work and `complete` it in that same transaction.
 *
 * Concurrent requests with the same key serialise on the primary key: the second insert waits for
 * the first transaction. If that commits, the second finds the stored response (`replay`); if it
 * rolls back (the operation failed), the second runs the operation itself. Because the key is
 * completed in the transaction that claims it, `in_progress` is never visible to other
 * transactions; the lease (`locked_until`) only satisfies the table's state check.
 *
 * Responses that are not stable over time (e.g. signed URLs) should store a reference (an ID) and
 * be rebuilt on replay.
 */
@Injectable()
export class IdempotencyRepository {
  async claim(tx: Tx, input: IdempotencyKeyInput): Promise<IdempotencyClaim> {
    const expiresAt = sql`now() + make_interval(secs => ${input.ttlSeconds})`;
    const lockedUntil = sql`now() + interval '1 minute'`;
    const claimed = await tx
      .insert(idempotencyKeys)
      .values({
        userId: input.userId,
        scope: input.scope,
        key: input.key,
        requestHash: input.requestHash,
        status: 'in_progress',
        lockedUntil,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [idempotencyKeys.userId, idempotencyKeys.scope, idempotencyKeys.key],
        // An expired key is taken over as if it were new.
        set: {
          requestHash: input.requestHash,
          status: 'in_progress',
          responseStatus: null,
          responseBody: null,
          lockedUntil,
          createdAt: sql`now()`,
          expiresAt,
        },
        setWhere: lte(idempotencyKeys.expiresAt, sql`now()`),
      })
      .returning({ key: idempotencyKeys.key });
    if (claimed.length > 0) return { kind: 'new' };

    const [existing] = await tx
      .select({
        requestHash: idempotencyKeys.requestHash,
        status: idempotencyKeys.status,
        responseStatus: idempotencyKeys.responseStatus,
        responseBody: idempotencyKeys.responseBody,
      })
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.userId, input.userId),
          eq(idempotencyKeys.scope, input.scope),
          eq(idempotencyKeys.key, input.key),
        ),
      );
    if (existing === undefined || existing.status === 'in_progress') {
      // Cannot happen with claim + complete in one transaction; fail loudly rather than run twice.
      throw new Error(`Idempotency key of ${input.scope} is in an unexpected state`);
    }
    if (existing.requestHash !== input.requestHash) return { kind: 'mismatch' };
    return {
      kind: 'replay',
      status: existing.responseStatus ?? 200,
      body: existing.responseBody,
    };
  }

  /** Stores the response of a claimed key (same transaction as `claim`). */
  async complete(
    tx: Tx,
    input: Pick<IdempotencyKeyInput, 'userId' | 'scope' | 'key'>,
    status: number,
    body: unknown,
  ): Promise<void> {
    await tx
      .update(idempotencyKeys)
      .set({
        status: 'completed',
        responseStatus: status,
        responseBody: body,
        lockedUntil: null,
      })
      .where(
        and(
          eq(idempotencyKeys.userId, input.userId),
          eq(idempotencyKeys.scope, input.scope),
          eq(idempotencyKeys.key, input.key),
        ),
      );
  }
}
