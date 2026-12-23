import {
  chatMessageEventSchema,
  chatReadEventSchema,
  chatTypingEventSchema,
  notificationCreatedEventSchema,
  offerUpdatedEventSchema,
  realtimeAckSchema,
  RealtimeErrorCode,
  type ChatMessageEvent,
  type ChatReadEvent,
  type ChatTypingEvent,
  type ChatTypingRequest,
  type NotificationCreatedEvent,
  type OfferUpdatedEvent,
  type RealtimeAck,
} from '@bholtav/validation';

/*
 * The website's one realtime connection per signed-in session (Step 14). The API saves every
 * message first and then broadcasts it through the realtime service; this connection only
 * receives those events and sends typing indicators. Anything missed while disconnected is
 * fetched again by the screens on `resync` (GET …/messages?after=…).
 */

/** What the connection indicator shows. */
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

/** Callbacks a socket reports to (one per socket.io event the app uses). */
export interface ChatSocketHandlers {
  onConnect(): void;
  /** `reason` as socket.io gives it (`io server disconnect`, `transport close`, …). */
  onDisconnect(reason: string): void;
  /** The handshake failed; `code` is the server's `error.data.code` when it sent one. */
  onConnectError(code: string | null): void;
  /** socket.io tries to reconnect by itself. */
  onReconnectAttempt(): void;
  onMessage(payload: unknown): void;
  onRead(payload: unknown): void;
  onTyping(payload: unknown): void;
  /** `offer:updated` (Step 15): a negotiation changed, as this user sees it. */
  onOfferUpdated(payload: unknown): void;
  /** `notification:created` (Step 16): a notification center row was created for this user. */
  onNotificationCreated(payload: unknown): void;
}

/** The part of a socket.io client socket the app uses (tests pass a fake). */
export interface ChatSocket {
  connect(): void;
  /** Disconnects for good and drops every listener. */
  close(): void;
  /** True while socket.io will retry by itself (false after a refused handshake). */
  readonly willRetry: boolean;
  /** Sends `chat:typing` and resolves with the acknowledgement (rejects on timeout). */
  sendTyping(payload: ChatTypingRequest): Promise<unknown>;
}

export interface ChatSocketFactoryOptions {
  url: string;
  /** Called before every connection attempt for the handshake's `auth` (a fresh access token). */
  auth: (callback: (data: { token: string }) => void) => void;
  handlers: ChatSocketHandlers;
}

export type ChatSocketFactory = (options: ChatSocketFactoryOptions) => ChatSocket;

/** Events the app listens to. */
export interface ChatRealtimeEvents {
  message: ChatMessageEvent;
  read: ChatReadEvent;
  typing: ChatTypingEvent;
  /** A negotiation changed: update its offer cards and the reservation banner. */
  offer: OfferUpdatedEvent;
  /** A notification center row was created: the new unread count (refresh the Alerts list). */
  notification: NotificationCreatedEvent;
  /** Connected again after a disconnect: fetch what may have been missed. */
  resync: undefined;
}

export interface ChatRealtimeOptions {
  url: string;
  /** A valid access token (refreshed when `forceRefresh` or about to expire), null if signed out. */
  getToken: (forceRefresh: boolean) => Promise<string | null>;
  createSocket: ChatSocketFactory;
  /** Default: navigator.onLine. */
  isOnline?: () => boolean;
  /** For tests: 0..1, default Math.random. */
  random?: () => number;
}

/** First retry after a refused handshake or a server disconnect, doubled up to RETRY_MAX_MS. */
export const RETRY_BASE_MS = 1000;
export const RETRY_MAX_MS = 30_000;

/**
 * The delay before reconnect attempt `attempt` (0-based): exponential backoff with ±50% jitter, so
 * that clients do not all reconnect at once after an outage.
 */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(attempt, 10));
  return Math.round(base * (0.5 + random()));
}

type Listener<E extends keyof ChatRealtimeEvents> = (payload: ChatRealtimeEvents[E]) => void;

/**
 * One realtime connection. socket.io reconnects by itself after network problems, but not after
 * the server refused the handshake (expired or revoked token) or closed the socket itself (the
 * access token expired): then this reconnects with a fresh token, with backoff.
 */
export class ChatRealtime {
  private socket: ChatSocket | null = null;
  private stateValue: ConnectionState = 'connecting';
  private readonly stateListeners = new Set<() => void>();
  private readonly listeners: { [E in keyof ChatRealtimeEvents]: Set<Listener<E>> } = {
    message: new Set(),
    read: new Set(),
    typing: new Set(),
    offer: new Set(),
    notification: new Set(),
    resync: new Set(),
  };
  private hasConnected = false;
  private attempts = 0;
  private forceRefresh = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;

  constructor(private readonly options: ChatRealtimeOptions) {}

  get state(): ConnectionState {
    return this.stateValue;
  }

  /** For useSyncExternalStore. */
  readonly subscribeState = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  readonly getState = (): ConnectionState => this.stateValue;

  on<E extends keyof ChatRealtimeEvents>(event: E, listener: Listener<E>): () => void {
    const set = this.listeners[event] as Set<Listener<E>>;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Opens the connection (again after stop()). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.hasConnected = false;
    this.attempts = 0;
    this.setState(this.online() ? 'connecting' : 'offline');
    this.socket = this.options.createSocket({
      url: this.options.url,
      auth: (callback) => {
        const force = this.forceRefresh;
        this.forceRefresh = false;
        void this.options.getToken(force).then(
          (token) => {
            callback({ token: token ?? '' });
          },
          () => {
            callback({ token: '' });
          },
        );
      },
      handlers: {
        onConnect: () => {
          this.handleConnect();
        },
        onDisconnect: (reason) => {
          this.handleDisconnect(reason);
        },
        onConnectError: (code) => {
          this.handleConnectError(code);
        },
        onReconnectAttempt: () => {
          this.setState(this.online() ? 'reconnecting' : 'offline');
        },
        onMessage: (payload) => {
          const parsed = chatMessageEventSchema.safeParse(payload);
          if (parsed.success) this.emit('message', parsed.data);
        },
        onRead: (payload) => {
          const parsed = chatReadEventSchema.safeParse(payload);
          if (parsed.success) this.emit('read', parsed.data);
        },
        onTyping: (payload) => {
          const parsed = chatTypingEventSchema.safeParse(payload);
          if (parsed.success) this.emit('typing', parsed.data);
        },
        onOfferUpdated: (payload) => {
          const parsed = offerUpdatedEventSchema.safeParse(payload);
          if (parsed.success) this.emit('offer', parsed.data);
        },
        onNotificationCreated: (payload) => {
          const parsed = notificationCreatedEventSchema.safeParse(payload);
          if (parsed.success) this.emit('notification', parsed.data);
        },
      },
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
    }
    this.socket.connect();
  }

  /** Closes the connection (sign-out, another user, page closed). */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.clearRetry();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
    }
    this.socket?.close();
    this.socket = null;
  }

  /**
   * Tells the other member whether this user is typing. Resolves with null, or an error code
   * (not a member, rate limited, not connected) that callers may ignore: typing is best effort.
   */
  async sendTyping(conversationId: string, isTyping: boolean): Promise<string | null> {
    const socket = this.socket;
    if (socket === null || this.stateValue !== 'connected') return RealtimeErrorCode.Unavailable;
    try {
      const ack = realtimeAckSchema.safeParse(
        await socket.sendTyping({ conversationId, isTyping }),
      );
      if (!ack.success) return RealtimeErrorCode.Unavailable;
      return ackError(ack.data);
    } catch {
      return RealtimeErrorCode.Unavailable;
    }
  }

  private handleConnect(): void {
    this.clearRetry();
    this.attempts = 0;
    const again = this.hasConnected;
    this.hasConnected = true;
    this.setState('connected');
    if (again) this.emit('resync', undefined);
  }

  private handleDisconnect(reason: string): void {
    if (!this.started || reason === 'io client disconnect') return;
    this.setState(this.online() ? 'reconnecting' : 'offline');
    // The server closed the socket (its access token expired): socket.io does not retry this.
    if (reason === 'io server disconnect') this.scheduleRetry();
  }

  private handleConnectError(code: string | null): void {
    if (!this.started) return;
    if (code === RealtimeErrorCode.Unauthenticated) this.forceRefresh = true;
    this.setState(!this.online() ? 'offline' : this.hasConnected ? 'reconnecting' : 'connecting');
    // A refused handshake is not retried by socket.io.
    if (this.socket !== null && !this.socket.willRetry) this.scheduleRetry();
  }

  private scheduleRetry(): void {
    this.clearRetry();
    if (!this.online()) return; // `online` reconnects at once.
    const delay = retryDelayMs(this.attempts, this.options.random);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.started) this.socket?.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private readonly handleOnline = (): void => {
    if (!this.started || this.stateValue === 'connected') return;
    this.clearRetry();
    this.setState(this.hasConnected ? 'reconnecting' : 'connecting');
    this.socket?.connect();
  };

  private readonly handleOffline = (): void => {
    if (this.started) this.setState('offline');
  };

  private online(): boolean {
    if (this.options.isOnline !== undefined) return this.options.isOnline();
    return typeof navigator === 'undefined' || navigator.onLine;
  }

  private setState(next: ConnectionState): void {
    if (next === this.stateValue) return;
    this.stateValue = next;
    for (const listener of this.stateListeners) listener();
  }

  private emit<E extends keyof ChatRealtimeEvents>(event: E, payload: ChatRealtimeEvents[E]): void {
    for (const listener of this.listeners[event] as Set<Listener<E>>) listener(payload);
  }
}

function ackError(ack: RealtimeAck): string | null {
  return 'ok' in ack ? null : ack.error;
}
