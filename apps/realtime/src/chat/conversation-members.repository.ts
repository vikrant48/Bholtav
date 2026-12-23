import { Inject, Injectable } from '@nestjs/common';
import { conversations, type Database, eq } from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';

/** The two members of a conversation. */
export interface ConversationMembers {
  readonly buyerId: string;
  readonly sellerId: string;
}

/** Reads conversation members (never writes: the API owns chats). */
@Injectable()
export class ConversationMembersRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /**
   * The members, or undefined when there is no such conversation. Reads the replica first; a
   * conversation created a moment ago may not be there yet (replica lag), so a miss is read again
   * from the primary.
   */
  async find(conversationId: string): Promise<ConversationMembers | undefined> {
    const fromReplica = await this.select(this.database.replica, conversationId);
    if (fromReplica !== undefined || !this.database.hasReplica) return fromReplica;
    return this.select(this.database.primary, conversationId);
  }

  private async select(
    db: Database['primary'],
    conversationId: string,
  ): Promise<ConversationMembers | undefined> {
    const [row] = await db
      .select({ buyerId: conversations.buyerId, sellerId: conversations.sellerId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return row;
  }
}
