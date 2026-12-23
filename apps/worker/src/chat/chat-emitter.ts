import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type ChatMessageEvent,
  ChatServerEvent,
  type ChatServerToClientEvents,
  type NotificationCreatedEvent,
  type OfferUpdatedEvent,
  socketIoRedisKey,
  userRoom,
} from '@bholtav/validation';
import { Emitter } from '@socket.io/redis-emitter';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/** The part of a Redis client the emitter uses. */
export interface PublishClient {
  publish(channel: string, message: Buffer | string): Promise<unknown>;
}

/**
 * Broadcasts saved chat messages to the members' user rooms through the realtime service's Redis
 * adapter channels (`<REDIS_KEY_PREFIX>socket.io`, the same key as the realtime service and the
 * API). Best effort: the message is already saved, and apps that miss the event fetch it when they
 * reconnect (`GET …/messages?after=`). Failures are logged, never thrown.
 */
@Injectable()
export class ChatEmitter implements OnApplicationShutdown {
  private readonly logger = new Logger('ChatEmitter');
  private readonly connection: Redis | undefined;
  private readonly emitter: Emitter<ChatServerToClientEvents>;

  constructor(@Inject(ENV) env: Env, client?: PublishClient) {
    let target = client;
    if (target === undefined) {
      // Its own connection, without the key prefix (pub/sub channels are named by the emitter).
      const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
      connection.on('error', (error: Error) => {
        this.logger.error(`Redis connection: ${error.message}`);
      });
      this.connection = connection;
      target = connection;
    }
    const publisher = target;
    // The emitter does not wait for PUBLISH: catch its failures here, or they would be unhandled
    // rejections.
    const safeClient = {
      publish: (channel: string, message: Buffer | string): void => {
        publisher.publish(channel, message).catch((error: unknown) => {
          this.logger.warn(`Could not broadcast a chat event: ${(error as Error).message}`);
        });
      },
    };
    this.emitter = new Emitter<ChatServerToClientEvents>(safeClient, {
      key: socketIoRedisKey(env.REDIS_KEY_PREFIX),
    });
  }

  /** Sends `chat:message` to every socket of these users. */
  message(userIds: readonly string[], event: ChatMessageEvent): void {
    if (userIds.length === 0) return;
    try {
      this.emitter.to(userIds.map((id) => userRoom(id))).emit(ChatServerEvent.Message, event);
    } catch (error) {
      this.logger.warn(`Could not broadcast a chat event: ${(error as Error).message}`);
    }
  }

  /**
   * Sends `offer:updated` to every socket of ONE user (Step 15): each member gets their own view of
   * the negotiation (a buyer never gets `declinedAutomatically`), so views are never shared.
   */
  offerUpdated(userId: string, event: OfferUpdatedEvent): void {
    try {
      this.emitter.to(userRoom(userId)).emit(ChatServerEvent.OfferUpdated, event);
    } catch (error) {
      this.logger.warn(`Could not broadcast an offer event: ${(error as Error).message}`);
    }
  }

  /**
   * Sends `notification:created` to every socket of ONE user (Step 16): a notification center row
   * was created; apps update their unread badge without refetching the list.
   */
  notificationCreated(userId: string, event: NotificationCreatedEvent): void {
    try {
      this.emitter.to(userRoom(userId)).emit(ChatServerEvent.NotificationCreated, event);
    } catch (error) {
      this.logger.warn(`Could not broadcast a notification event: ${(error as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.connection !== undefined && this.connection.status !== 'end') {
      await this.connection.quit();
    }
  }
}
