import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { presenceRedisKey } from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

/**
 * Presence (Step 16): which users have the app open, so the worker can skip chat pushes for them
 * (user decision). Each user has a sorted set (`presenceRedisKey`) of their open sockets, scored by
 * the last heartbeat in ms. This process refreshes its sockets every PRESENCE_HEARTBEAT_SECONDS;
 * the worker counts a user online while a socket's score is newer than PRESENCE_STALE_SECONDS.
 * Sockets of a crashed instance simply go stale, and the key expires once nobody refreshes it.
 *
 * Best effort: a Redis failure only means a push may be sent (or skipped) once; it never refuses a
 * connection. Stores socket IDs only, no personal data.
 */
@Injectable()
export class PresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Presence');
  /** This process' sockets: socket ID → user ID. */
  private readonly sockets = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.heartbeat();
    }, this.env.PRESENCE_HEARTBEAT_SECONDS * 1_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer !== undefined) clearInterval(this.timer);
    const entries = [...this.sockets.entries()];
    this.sockets.clear();
    if (entries.length === 0) return;
    const pipeline = this.redis.pipeline();
    for (const [socketId, userId] of entries) pipeline.zrem(this.key(userId), socketId);
    await pipeline.exec().catch((error: unknown) => {
      this.logger.warn(`Could not clear presence: ${(error as Error).message}`);
    });
  }

  /** A socket of `userId` connected. Never throws. */
  async connected(userId: string, socketId: string): Promise<void> {
    this.sockets.set(socketId, userId);
    await this.write([[socketId, userId]], Date.now());
  }

  /** A socket disconnected. Never throws. */
  async disconnected(socketId: string): Promise<void> {
    const userId = this.sockets.get(socketId);
    if (userId === undefined) return;
    this.sockets.delete(socketId);
    try {
      await this.redis.zrem(this.key(userId), socketId);
    } catch (error) {
      this.logger.warn(`Could not clear presence: ${(error as Error).message}`);
    }
  }

  /** Refreshes every socket of this process (also drops stale members). Never throws. */
  async heartbeat(now: number = Date.now()): Promise<void> {
    if (this.sockets.size === 0) return;
    await this.write([...this.sockets.entries()], now);
  }

  private async write(entries: readonly (readonly [string, string])[], now: number): Promise<void> {
    const staleBefore = now - this.env.PRESENCE_STALE_SECONDS * 1_000;
    // Outlives the stale window, so a set nobody refreshes disappears by itself.
    const ttlSeconds = this.env.PRESENCE_STALE_SECONDS + this.env.PRESENCE_HEARTBEAT_SECONDS;
    const pipeline = this.redis.pipeline();
    const users = new Set<string>();
    for (const [socketId, userId] of entries) {
      pipeline.zadd(this.key(userId), now, socketId);
      users.add(userId);
    }
    for (const userId of users) {
      pipeline.zremrangebyscore(this.key(userId), '-inf', `(${String(staleBefore)}`);
      pipeline.expire(this.key(userId), ttlSeconds);
    }
    try {
      await pipeline.exec();
    } catch (error) {
      this.logger.warn(`Could not write presence: ${(error as Error).message}`);
    }
  }

  /** The client adds REDIS_KEY_PREFIX itself. */
  private key(userId: string): string {
    return presenceRedisKey('', userId);
  }
}
