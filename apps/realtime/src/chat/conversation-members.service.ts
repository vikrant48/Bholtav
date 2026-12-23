import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';
import {
  type ConversationMembers,
  ConversationMembersRepository,
} from './conversation-members.repository.js';

/** Redis key of a conversation's cached members (members never change). */
export function conversationMembersCacheKey(conversationId: string): string {
  return `chat:members:v1:${conversationId}`;
}

const cachedMembersSchema = z.strictObject({ buyerId: z.uuid(), sellerId: z.uuid() });

/**
 * Who may send typing events in a conversation: its buyer and seller. Cached in Redis for
 * CHAT_MEMBERS_CACHE_SECONDS (the members of a conversation never change). Unknown conversations
 * are not cached, so one created a moment ago is found on the next event. The cache is optional:
 * when Redis fails, the database answers.
 */
@Injectable()
export class ConversationMembersService {
  private readonly logger = new Logger('ConversationMembers');

  constructor(
    private readonly repository: ConversationMembersRepository,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async find(conversationId: string): Promise<ConversationMembers | undefined> {
    const key = conversationMembersCacheKey(conversationId);
    const cached = await this.readCache(key);
    if (cached !== undefined) return cached;

    const members = await this.repository.find(conversationId);
    if (members !== undefined) await this.writeCache(key, members);
    return members;
  }

  /** The member who is not `userId`; undefined when `userId` is not a member. */
  static otherMember(members: ConversationMembers, userId: string): string | undefined {
    if (members.buyerId === userId) return members.sellerId;
    if (members.sellerId === userId) return members.buyerId;
    return undefined;
  }

  private async readCache(key: string): Promise<ConversationMembers | undefined> {
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return undefined;
      const parsed = cachedMembersSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : undefined;
    } catch (error) {
      this.logger.warn(`Members cache read failed: ${(error as Error).message}`);
      return undefined;
    }
  }

  private async writeCache(key: string, members: ConversationMembers): Promise<void> {
    try {
      await this.redis.set(
        key,
        JSON.stringify({ buyerId: members.buyerId, sellerId: members.sellerId }),
        'EX',
        this.env.CHAT_MEMBERS_CACHE_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`Members cache write failed: ${(error as Error).message}`);
    }
  }
}
