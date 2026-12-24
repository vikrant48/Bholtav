import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { publicMediaUrl, type Tx } from '@bholtav/db';
import {
  AuthErrorCode,
  BlockErrorCode,
  type BlockedUsersPage,
  type BlockedUsersQuery,
  type BlockStatus,
  MAX_BLOCKED_USERS,
  UserBlockedCode,
  ValidationMessage,
} from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { lockActiveUser } from '../common/active-user.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { REDIS } from '../redis/redis.module.js';
import {
  BLOCK_SET_CACHE_PREFIX,
  BLOCK_SET_CACHE_TTL_SECONDS,
  BLOCK_WRITE_LIMIT,
} from './moderation.constants.js';
import { type BlockedUserRecord, UserBlocksRepository } from './user-blocks.repository.js';

const blockSetSchema = z.array(z.uuid());

function decodeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

/**
 * Blocking users (brief §2 "report/block users", Step 19).
 *
 * A block works both ways for contact: the blocked user cannot chat, make offers or order on the
 * blocker's listings, and the blocker cannot contact them either (`assertCanContact`, 403
 * `user.blocked`, the same generic code for both sides, so nobody learns who blocked whom). The
 * blocker no longer sees the blocked user's listings in search and the home feed (`blockSet`).
 *
 * Each user's block set (both directions) is cached in Redis and dropped for both users on every
 * change. Contact checks read the database inside the write's transaction (exact).
 */
@Injectable()
export class BlocksService {
  private readonly logger = new Logger(BlocksService.name);

  constructor(
    private readonly repository: UserBlocksRepository,
    private readonly limiter: RateLimiter,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** `POST /v1/blocks`: idempotent (blocking a blocked user again changes nothing). */
  async block(userId: string, targetId: string): Promise<void> {
    if (targetId === userId) throw new BadRequestException(BlockErrorCode.CannotBlockSelf);
    await this.limiter.consume('user:block-write', userId, BLOCK_WRITE_LIMIT);
    const created = await this.repository.primary.transaction(async (tx) => {
      // `no key update` serialises the caller's own block writes (the 500 limit).
      if (!(await lockActiveUser(tx, userId, 'no key update'))) {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      const status = await this.repository.userStatus(tx, targetId);
      if (status === undefined || status === 'deleted') {
        throw new NotFoundException(BlockErrorCode.NotFound);
      }
      if (await this.repository.exists(tx, userId, targetId)) return false;
      if ((await this.repository.countOf(tx, userId)) >= MAX_BLOCKED_USERS) {
        throw new ConflictException(BlockErrorCode.LimitReached);
      }
      return this.repository.insert(tx, userId, targetId);
    });
    if (created) await this.forget([userId, targetId]);
  }

  /** `DELETE /v1/blocks/{userId}`: idempotent. */
  async unblock(userId: string, targetId: string): Promise<void> {
    await this.limiter.consume('user:block-write', userId, BLOCK_WRITE_LIMIT);
    if (await this.repository.delete(userId, targetId)) await this.forget([userId, targetId]);
  }

  /** `GET /v1/blocks/{userId}`: whether the CALLER blocked this user (never the other way). */
  async status(userId: string, targetId: string): Promise<BlockStatus> {
    return { blocked: await this.repository.exists(this.repository.primary, userId, targetId) };
  }

  /** `GET /v1/me/blocks`: the users the caller blocked, newest first. */
  async list(userId: string, query: BlockedUsersQuery): Promise<BlockedUsersPage> {
    const after = decodeCursor(query.cursor);
    const rows = await this.repository.page(userId, after, query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.toBlockedUser(row)),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.blockedId })
          : null,
    };
  }

  /**
   * Refuses contact between two users when either blocked the other (403 `user.blocked`). Call it
   * inside the write's transaction.
   */
  async assertCanContact(tx: Tx, a: string, b: string): Promise<void> {
    // A suspended, banned or deleted account gets the same generic code as a block (Step 20): the
    // other user is never told why, and a seller cannot reserve an item for an account that can
    // no longer sign in (its open offers just expire).
    if (
      (await this.repository.blockedEitherWay(tx, a, b)) ||
      !(await this.repository.bothActive(tx, a, b))
    ) {
      throw new ForbiddenException(UserBlockedCode);
    }
  }

  /** Every user the user blocked or was blocked by (cached; read from the database on a miss). */
  async blockSet(userId: string): Promise<ReadonlySet<string>> {
    const key = `${BLOCK_SET_CACHE_PREFIX}${userId}`;
    try {
      const raw = await this.redis.get(key);
      if (raw !== null) {
        const parsed = blockSetSchema.safeParse(JSON.parse(raw));
        if (parsed.success) return new Set(parsed.data);
      }
    } catch (error) {
      this.logger.warn(`Block set cache read failed: ${(error as Error).message}`);
    }
    const ids = await this.repository.blockSet(userId);
    try {
      await this.redis.set(key, JSON.stringify(ids), 'EX', BLOCK_SET_CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Block set cache write failed: ${(error as Error).message}`);
    }
    return new Set(ids);
  }

  private async forget(userIds: readonly string[]): Promise<void> {
    try {
      await this.redis.del(...userIds.map((id) => `${BLOCK_SET_CACHE_PREFIX}${id}`));
    } catch (error) {
      // The cached sets expire within BLOCK_SET_CACHE_TTL_SECONDS; contact checks read the database.
      this.logger.warn(`Block set cache invalidation failed: ${(error as Error).message}`);
    }
  }

  private toBlockedUser(row: BlockedUserRecord) {
    const deleted = row.status === 'deleted';
    const avatar = deleted ? null : row.avatar;
    return {
      id: row.blockedId,
      displayName: deleted ? null : row.displayName,
      avatarUrl:
        avatar?.status === 'ready' && avatar.variants !== null
          ? publicMediaUrl(this.env.MEDIA_PUBLIC_BASE_URL, avatar.variants.thumb.key)
          : null,
      blockedAt: row.createdAt.toISOString(),
    };
  }
}
