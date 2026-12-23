import type {
  ChatMessageEvent,
  ChatReadEvent,
  ChatTypingEvent,
  NotificationCreatedEvent,
  OfferUpdatedEvent,
} from '@bholtav/validation';
import type { ChatSocket, ChatSocketFactory } from './chat-socket';

/**
 * Connection state shown to the user:
 * - `idle`: not started (signed out) or stopped.
 * - `connecting`: first connection of this session.
 * - `connected`: live.
 * - `reconnecting`: the connection dropped; trying again.
 * - `offline`: several attempts in a row failed (no network, service down); still trying.
 */
export type RealtimeState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface RealtimeListener {
  message?: (event: ChatMessageEvent) => void;
  read?: (event: ChatReadEvent) => void;
  typing?: (event: ChatTypingEvent) => void;
  /** A negotiation changed: update its offer cards and the reserved banner. */
  offerUpdated?: (event: OfferUpdatedEvent) => void;
  /** A notification center row was created: the user's new unread count. */
  notificationCreated?: (event: NotificationCreatedEvent) => void;
  /** Connected again after a drop: fetch what was missed (`GET …/messages?after=`). */
  resync?: () => void;
  state?: (state: RealtimeState) => void;
}

/** Failed attempts in a row after which the state shows `offline`. */
export const OFFLINE_AFTER_FAILURES = 3;
/** First delay of our own reconnects (after a refusal or a server close); doubles up to the max. */
export const RECONNECT_BASE_MS = 1000;
export const RECONNECT_MAX_MS = 30_000;

export interface ChatRealtimeOptions {
  createSocket: ChatSocketFactory;
  /** A fresh access token, or null when signed out. */
  getToken: () => Promise<string | null>;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * One realtime connection per signed-in app session.
 *
 * Socket.IO reconnects by itself after network problems, but not after the server refused the
 * sign-in (`connect_error` with a code, e.g. an access token that expired meanwhile) or closed the
 * socket (`io server disconnect`, sent when the access token expires). In those cases this class
 * reconnects itself with a growing delay; every attempt asks for a fresh access token. After a
 * reconnect, listeners get `resync` so open chats fetch the messages they missed.
 */
export class ChatRealtime {
  private readonly listeners = new Set<RealtimeListener>();
  private readonly socket: ChatSocket;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private currentState: RealtimeState = 'idle';
  private started = false;
  private everConnected = false;
  private failures = 0;
  private retryTimer: unknown = null;
  private lastRefusal: string | null = null;

  constructor(private readonly options: ChatRealtimeOptions) {
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer =
      options.clearTimer ??
      ((handle) => {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      });
    this.socket = options.createSocket({
      getToken: options.getToken,
      handlers: {
        onConnect: () => {
          this.handleConnect();
        },
        onDisconnect: (reason) => {
          this.handleDisconnect(reason);
        },
        onConnectError: (code, willRetry) => {
          this.handleConnectError(code, willRetry);
        },
        onMessage: (event) => {
          for (const listener of this.listeners) listener.message?.(event);
        },
        onRead: (event) => {
          for (const listener of this.listeners) listener.read?.(event);
        },
        onTyping: (event) => {
          for (const listener of this.listeners) listener.typing?.(event);
        },
        onOfferUpdated: (event) => {
          for (const listener of this.listeners) listener.offerUpdated?.(event);
        },
        onNotificationCreated: (event) => {
          for (const listener of this.listeners) listener.notificationCreated?.(event);
        },
      },
    });
  }

  get state(): RealtimeState {
    return this.currentState;
  }

  subscribe(listener: RealtimeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.setState(this.everConnected ? 'reconnecting' : 'connecting');
    this.socket.connect();
  }

  stop(): void {
    this.started = false;
    this.cancelRetry();
    this.socket.disconnect();
    this.setState('idle');
  }

  /** The app came back to the foreground: reconnect now if the connection is down. */
  wake(): void {
    if (!this.started || this.socket.connected) return;
    this.cancelRetry();
    this.socket.connect();
  }

  /** Sends the typing state; best effort (dropped while not connected). */
  sendTyping(conversationId: string, isTyping: boolean): void {
    if (!this.socket.connected) return;
    void this.socket.emitTyping({ conversationId, isTyping }).catch(() => undefined);
  }

  private handleConnect(): void {
    this.cancelRetry();
    this.failures = 0;
    this.lastRefusal = null;
    const reconnected = this.everConnected;
    this.everConnected = true;
    this.setState('connected');
    if (reconnected) for (const listener of this.listeners) listener.resync?.();
  }

  private handleDisconnect(reason: string): void {
    if (!this.started || reason === 'io client disconnect') return;
    this.setState('reconnecting');
    // Socket.IO does not retry after the server closed the socket (token expired): we do.
    if (reason === 'io server disconnect') this.scheduleRetry();
  }

  private handleConnectError(code: string | null, willRetry: boolean): void {
    if (!this.started) return;
    this.failures += 1;
    this.setState(
      this.failures >= OFFLINE_AFTER_FAILURES
        ? 'offline'
        : this.everConnected
          ? 'reconnecting'
          : 'connecting',
    );
    // Network problems: Socket.IO retries by itself.
    if (willRetry) return;
    // Refused by the server (`auth.unauthenticated`: the token expired or was refused; or the
    // service failed). Every attempt asks for a fresh token; if the user was signed out meanwhile,
    // the provider stops this connection.
    this.lastRefusal = code;
    this.scheduleRetry();
  }

  /** The last refusal code of the server (e.g. `auth.unauthenticated`), for diagnostics. */
  get refusal(): string | null {
    return this.lastRefusal;
  }

  private scheduleRetry(): void {
    this.cancelRetry();
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** Math.max(0, this.failures - 1),
      RECONNECT_MAX_MS,
    );
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      if (this.started) this.socket.connect();
    }, delay);
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    this.clearTimer(this.retryTimer);
    this.retryTimer = null;
  }

  private setState(state: RealtimeState): void {
    if (state === this.currentState) return;
    this.currentState = state;
    for (const listener of this.listeners) listener.state?.(state);
  }
}
