import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  ChatClientEvent,
  ChatServerEvent,
  type RealtimeAck,
  RealtimeErrorCode,
  userRoom,
} from '@bholtav/validation';
import { RealtimeConnectError, SocketAuthenticator } from '../auth/socket-authenticator.js';
import { ChatTypingService } from '../chat/chat-typing.service.js';
import { PresenceService } from '../presence/presence.service.js';
import type { PongPayload, RealtimeServer, RealtimeSocket } from './socket.types.js';

export type { PongPayload } from './socket.types.js';

/** setTimeout cannot wait longer than this (about 24.8 days); access tokens live ≤ 15 min. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Root Socket.IO gateway.
 *
 * - Sign-in on connect: the handshake must carry a valid access token (`auth: { token }`) of a
 *   session that was not signed out; otherwise the connection is refused with `connect_error`
 *   (`error.data.code`, a RealtimeErrorCode). The socket is closed when the token expires; the
 *   client reconnects with a fresh token.
 * - Each socket joins only its user's room (`userRoom`). Clients can never join rooms: the API and
 *   the worker emit messages and read receipts to user rooms through the Redis emitter.
 * - `chat:typing` is forwarded to the other member of the conversation only.
 * - Presence (Step 16): open sockets are kept in Redis (`PresenceService`) so the worker skips chat
 *   pushes for users who have the app open.
 */
@WebSocketGateway()
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger('EventsGateway');
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>();

  @WebSocketServer()
  private server!: RealtimeServer;

  constructor(
    private readonly authenticator: SocketAuthenticator,
    private readonly typing: ChatTypingService,
    private readonly presence: PresenceService,
  ) {}

  afterInit(server: RealtimeServer): void {
    server.use((socket, next) => {
      this.authenticator.authenticate(socket.handshake.auth).then(
        (auth) => {
          socket.data.auth = auth;
          next();
        },
        (error: unknown) => {
          if (error instanceof RealtimeConnectError) {
            next(error);
            return;
          }
          this.logger.error(`Socket sign-in failed: ${(error as Error).message}`);
          next(new RealtimeConnectError(RealtimeErrorCode.Unavailable));
        },
      );
    });
  }

  async handleConnection(socket: RealtimeSocket): Promise<void> {
    const auth = (socket.data as Partial<RealtimeSocket['data']>).auth;
    if (auth === undefined) {
      // Only possible if the middleware did not run: never keep an anonymous socket.
      socket.disconnect(true);
      return;
    }
    const remaining = auth.expiresAt - Date.now();
    if (remaining <= 0) {
      socket.disconnect(true);
      return;
    }
    this.expiryTimers.set(
      socket.id,
      setTimeout(
        () => {
          socket.disconnect(true);
        },
        Math.min(remaining, MAX_TIMER_MS),
      ),
    );
    await socket.join(userRoom(auth.userId));
    // The worker skips chat pushes while the user is online (Step 16).
    await this.presence.connected(auth.userId, socket.id);
  }

  handleDisconnect(socket: RealtimeSocket): void {
    const timer = this.expiryTimers.get(socket.id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.expiryTimers.delete(socket.id);
    }
    void this.presence.disconnected(socket.id);
  }

  @SubscribeMessage('ping')
  handlePing(): PongPayload {
    return { serverTime: new Date().toISOString() };
  }

  /** The acknowledgement is the return value: `{ ok: true }` or `{ error }`. */
  @SubscribeMessage(ChatClientEvent.Typing)
  async handleTyping(
    @ConnectedSocket() socket: RealtimeSocket,
    @MessageBody() payload: unknown,
  ): Promise<RealtimeAck> {
    const outcome = await this.typing.handle(socket.data.auth, payload);
    if ('recipientId' in outcome) {
      this.server.to(userRoom(outcome.recipientId)).emit(ChatServerEvent.Typing, outcome.event);
    } else if (outcome.signedOut === true) {
      // Answer first, then close: the client learns why and signs in again.
      setImmediate(() => {
        socket.disconnect(true);
      });
    }
    return outcome.ack;
  }
}
