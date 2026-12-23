import {
  type ChatClientToServerEvents,
  type ChatServerToClientEvents,
  chatMessageEventSchema,
  chatReadEventSchema,
  chatTypingEventSchema,
  notificationCreatedEventSchema,
  offerUpdatedEventSchema,
  RealtimeErrorCode,
  realtimeAckSchema,
} from '@bholtav/validation';
import { io, type Socket } from 'socket.io-client';
import type { ChatSocket, ChatSocketFactory } from './chat-socket';

/** How long a `chat:typing` acknowledgement may take. */
const ACK_TIMEOUT_MS = 5000;

/** The refusal code a `connect_error` carries (`error.data.code`), if any. */
function refusalCode(error: Error): string | null {
  const data = (error as Error & { data?: unknown }).data;
  if (typeof data !== 'object' || data === null || !('code' in data)) return null;
  return typeof data.code === 'string' ? data.code : null;
}

/**
 * The production realtime connection: socket.io-client to apps/realtime over WebSocket only
 * (long polling is unreliable on React Native and the service does not need it). Incoming events
 * are checked against the shared schemas; anything else is ignored.
 */
export function createSocketIoChatSocket(url: string): ChatSocketFactory {
  return ({ getToken, handlers }): ChatSocket => {
    const socket: Socket<ChatServerToClientEvents, ChatClientToServerEvents> = io(url, {
      autoConnect: false,
      transports: ['websocket'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30_000,
      // Called on every connection attempt, so each one carries a fresh access token.
      auth: (send) => {
        getToken().then(
          (token) => {
            send({ token: token ?? '' });
          },
          () => {
            send({ token: '' });
          },
        );
      },
    });

    socket.on('connect', handlers.onConnect);
    socket.on('disconnect', (reason) => {
      handlers.onDisconnect(reason);
    });
    socket.on('connect_error', (error) => {
      handlers.onConnectError(refusalCode(error), socket.active);
    });
    socket.on('chat:message', (payload) => {
      const parsed = chatMessageEventSchema.safeParse(payload);
      if (parsed.success) handlers.onMessage(parsed.data);
    });
    socket.on('chat:read', (payload) => {
      const parsed = chatReadEventSchema.safeParse(payload);
      if (parsed.success) handlers.onRead(parsed.data);
    });
    socket.on('chat:typing', (payload) => {
      const parsed = chatTypingEventSchema.safeParse(payload);
      if (parsed.success) handlers.onTyping(parsed.data);
    });
    socket.on('offer:updated', (payload) => {
      const parsed = offerUpdatedEventSchema.safeParse(payload);
      if (parsed.success) handlers.onOfferUpdated(parsed.data);
    });
    socket.on('notification:created', (payload) => {
      const parsed = notificationCreatedEventSchema.safeParse(payload);
      if (parsed.success) handlers.onNotificationCreated(parsed.data);
    });

    return {
      get connected() {
        return socket.connected;
      },
      connect: () => {
        socket.connect();
      },
      disconnect: () => {
        socket.disconnect();
      },
      emitTyping: async (payload) => {
        try {
          const ack: unknown = await socket
            .timeout(ACK_TIMEOUT_MS)
            .emitWithAck('chat:typing', payload);
          const parsed = realtimeAckSchema.safeParse(ack);
          return parsed.success ? parsed.data : { error: RealtimeErrorCode.Unavailable };
        } catch {
          return { error: RealtimeErrorCode.Unavailable };
        }
      },
    };
  };
}
