import { Inject, Injectable } from '@nestjs/common';
import { type Database, type SQL, sql, type StoredSystemMessageData, type Tx } from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** A system message written into one conversation. */
export interface InsertedSystemMessage {
  readonly messageId: string;
  readonly conversationId: string;
  readonly buyerId: string;
  readonly sellerId: string;
  readonly createdAt: Date;
}

/** One batch of a listing's conversations. */
export interface SystemMessageBatch {
  /** Conversations looked at (a full batch means there may be more). */
  readonly scanned: number;
  /** The last conversation looked at: the next batch starts after it. */
  readonly lastConversationId: string | null;
  readonly inserted: readonly InsertedSystemMessage[];
}

function uuidList(ids: readonly string[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * System messages in chats (Step 14). On the primary: jobs run right after the commits that
 * trigger them, and they write.
 */
@Injectable()
export class ChatSystemMessagesRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  /**
   * Posts `data` as a system message into the next `limit` conversations of the listing (in ID
   * order after `afterId`) that have messages. Conversations nobody wrote in yet are not listed in
   * the apps and get nothing.
   *
   * Idempotent: a conversation whose newest system message already has this code is skipped, so a
   * retried job (at-least-once delivery) posts nothing twice. The conversations are locked like
   * the API locks one to send a message, so `last_message_*` stays the newest message; it never
   * moves back to an older one. Unread counts do not change: system notices are not unread
   * messages.
   */
  async insertBatch(
    tx: Tx,
    listingId: string,
    data: StoredSystemMessageData,
    afterId: string | null,
    limit: number,
  ): Promise<SystemMessageBatch> {
    // Reading the newest system message is bounded by the conversation's created_at, so only the
    // partitions since then are scanned.
    const candidates = await tx.execute<{
      id: string;
      buyerId: string;
      sellerId: string;
      lastSystemCode: string | null;
    }>(sql`
      SELECT c.id, c.buyer_id AS "buyerId", c.seller_id AS "sellerId",
        (SELECT m.data ->> 'code'
         FROM messages m
         WHERE m.conversation_id = c.id
           AND m.type = 'system'
           AND m.created_at >= c.created_at
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1) AS "lastSystemCode"
      FROM conversations c
      WHERE c.listing_id = ${listingId}::uuid
        AND c.last_message_at IS NOT NULL
        ${afterId === null ? sql`` : sql`AND c.id > ${afterId}::uuid`}
      ORDER BY c.id
      LIMIT ${limit}
      FOR UPDATE OF c`);
    const rows = candidates.rows;
    const lastConversationId = rows.at(-1)?.id ?? null;
    const targets = rows.filter((row) => row.lastSystemCode !== data.code);
    if (targets.length === 0) {
      return { scanned: rows.length, lastConversationId, inserted: [] };
    }

    const members = new Map(targets.map((row) => [row.id, row]));
    // clock_timestamp(): taken after the locks, so the notice is newer than any message committed
    // before it (now() would be the start of this transaction).
    const result = await tx.execute<{
      messageId: string;
      conversationId: string;
      createdAt: Date | string;
    }>(sql`
      WITH inserted AS (
        INSERT INTO messages (conversation_id, sender_id, type, data, created_at)
        SELECT c.id, NULL, 'system', ${JSON.stringify(data)}::jsonb, clock_timestamp()
        FROM conversations c
        WHERE c.id IN (${uuidList(targets.map((row) => row.id))})
        RETURNING id, conversation_id, created_at
      ), updated AS (
        UPDATE conversations c
        SET last_message_at = i.created_at,
            last_message_id = i.id,
            last_message_sender_id = NULL,
            last_message_type = 'system',
            last_message_preview = NULL
        FROM inserted i
        WHERE c.id = i.conversation_id
          AND (c.last_message_at IS NULL OR c.last_message_at <= i.created_at)
        RETURNING c.id
      )
      SELECT i.id AS "messageId", i.conversation_id AS "conversationId", i.created_at AS "createdAt"
      FROM inserted i
      ORDER BY i.conversation_id`);

    const inserted = result.rows.flatMap((row): InsertedSystemMessage[] => {
      const conversation = members.get(row.conversationId);
      if (conversation === undefined) return [];
      return [
        {
          messageId: row.messageId,
          conversationId: row.conversationId,
          buyerId: conversation.buyerId,
          sellerId: conversation.sellerId,
          createdAt: toDate(row.createdAt),
        },
      ];
    });
    return { scanned: rows.length, lastConversationId, inserted };
  }
}
