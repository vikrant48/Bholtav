import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import {
  type ChatMessageEvent,
  type ChatReadEvent,
  ChatServerEvent,
  type ChatServerToClientEvents,
  type OfferUpdatedEvent,
  socketIoRedisKey,
  userRoom,
} from '@bholtav/validation';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';

/** The publishing side the emitter needs (it never reads replies). */
interface Publisher {
  publish(channel: string, message: string | Buffer): void;
}

/**
 * Broadcasts saved chat changes to the members' sockets (Step 14): publishes into the realtime
 * service's Socket.IO Redis adapter with `@socket.io/redis-emitter`, so the event reaches every
 * socket of the user on every realtime server. Only ever to user rooms (`userRoom`).
 *
 * Best effort, after the database commit: a failed publish is logged and dropped. Clients fetch
 * what they missed with `GET …/messages?after=` when they reconnect, and the push notification
 * (Step 16) goes through the outbox, not through here.
 */
@Injectable()
export class ChatBroadcaster implements OnApplicationShutdown {
  private readonly logger = new Logger(ChatBroadcaster.name);
  /** Its own connection without `keyPrefix` (pub/sub channels are not keys). */
  private readonly redis: Redis;
  private readonly emitter: Emitter<ChatServerToClientEvents>;

  constructor(@Inject(ENV) env: Env) {
    this.redis = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      // Give up quickly: a broadcast that cannot be sent now is not worth queueing.
      maxRetriesPerRequest: 1,
    });
    this.redis.on('error', (error: Error) => {
      this.logger.warn(`Redis (chat broadcasts) error: ${error.message}`);
    });
    const publisher: Publisher = {
      publish: (channel, message) => {
        // The emitter does not wait for or check the publish: never leave a rejection unhandled.
        this.redis.publish(channel, message).catch((error: unknown) => {
          this.logger.warn(
            `Chat broadcast failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      },
    };
    this.emitter = new Emitter<ChatServerToClientEvents>(publisher, {
      key: socketIoRedisKey(env.REDIS_KEY_PREFIX),
    });
  }

  /** `chat:message` to both members. */
  message(memberIds: readonly string[], payload: ChatMessageEvent): void {
    this.send(() => {
      this.emitter.to(memberIds.map(userRoom)).emit(ChatServerEvent.Message, payload);
    });
  }

  /**
   * `chat:message` to one member: offer cards are built per viewer (allowed actions, and only the
   * seller may see that a decline was automatic), so each member gets their own payload.
   */
  messageTo(recipientId: string, payload: ChatMessageEvent): void {
    this.send(() => {
      this.emitter.to(userRoom(recipientId)).emit(ChatServerEvent.Message, payload);
    });
  }

  /** `offer:updated` to one member, with that member's view of the negotiation (Step 15). */
  offerUpdated(recipientId: string, payload: OfferUpdatedEvent): void {
    this.send(() => {
      this.emitter.to(userRoom(recipientId)).emit(ChatServerEvent.OfferUpdated, payload);
    });
  }

  /** `chat:read` to the other member (the reader's own devices update themselves). */
  read(recipientId: string, payload: ChatReadEvent): void {
    this.send(() => {
      this.emitter.to(userRoom(recipientId)).emit(ChatServerEvent.Read, payload);
    });
  }

  private send(emit: () => void): void {
    try {
      emit();
    } catch (error) {
      this.logger.warn(
        `Chat broadcast failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status === 'ready') {
      await this.redis.quit();
    } else {
      this.redis.disconnect();
    }
  }
}
