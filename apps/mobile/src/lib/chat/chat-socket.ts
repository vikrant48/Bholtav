import type {
  ChatMessageEvent,
  ChatReadEvent,
  ChatTypingEvent,
  ChatTypingRequest,
  NotificationCreatedEvent,
  OfferUpdatedEvent,
  RealtimeAck,
} from '@bholtav/validation';

/**
 * What the app needs from a realtime connection (apps/realtime, Socket.IO). The production one is
 * `createSocketIoChatSocket` (socket.io-client); tests pass a fake. Keeping socket.io-client
 * behind this interface lets the reconnect logic (`ChatRealtime`) be tested without a server.
 */
export interface ChatSocketHandlers {
  /** Connected and signed in (also after every reconnect). */
  onConnect: () => void;
  /**
   * The connection closed. `reason` is Socket.IO's: `io server disconnect` (closed by the server,
   * e.g. the access token expired: not retried by Socket.IO), `io client disconnect` (we closed
   * it), or a transport problem (Socket.IO retries by itself).
   */
  onDisconnect: (reason: string) => void;
  /**
   * Connecting failed. `code` is the server's refusal code (`error.data.code`, a
   * RealtimeErrorCode) or null for network errors. `willRetry` is true when Socket.IO tries
   * again by itself (network errors), false after a refusal by the server's sign-in check.
   */
  onConnectError: (code: string | null, willRetry: boolean) => void;
  onMessage: (event: ChatMessageEvent) => void;
  onRead: (event: ChatReadEvent) => void;
  onTyping: (event: ChatTypingEvent) => void;
  /** A negotiation changed (Step 15): the recipient's own view of it. */
  onOfferUpdated: (event: OfferUpdatedEvent) => void;
  /** A notification center row was created for the user (Step 16): the new unread count. */
  onNotificationCreated: (event: NotificationCreatedEvent) => void;
}

export interface ChatSocket {
  readonly connected: boolean;
  /** Opens the connection (asks `getToken` for the access token on every attempt). */
  connect: () => void;
  /** Closes the connection; no automatic reconnect afterwards. */
  disconnect: () => void;
  /** Sends `chat:typing`; resolves with the server's acknowledgement. */
  emitTyping: (payload: ChatTypingRequest) => Promise<RealtimeAck>;
}

export interface ChatSocketOptions {
  /** A fresh access token (refreshed when about to expire), or null when signed out. */
  getToken: () => Promise<string | null>;
  handlers: ChatSocketHandlers;
}

export type ChatSocketFactory = (options: ChatSocketOptions) => ChatSocket;
