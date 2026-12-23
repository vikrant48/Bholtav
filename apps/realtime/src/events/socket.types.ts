import type { ChatClientToServerEvents, ChatServerToClientEvents } from '@bholtav/validation';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import type { SocketAuth } from '../auth/access-token.verifier.js';

export interface PongPayload {
  serverTime: string;
}

/** Events clients send: chat events plus `ping` (a connection check). */
export interface ClientToServerEvents extends ChatClientToServerEvents {
  ping: (ack: (pong: PongPayload) => void) => void;
}

/** Events the server sends (to user rooms only). */
export type ServerToClientEvents = ChatServerToClientEvents;

/** Per-socket data, set by the sign-in middleware before the connection is accepted. */
export interface SocketData {
  auth: SocketAuth;
}

export type RealtimeServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;
export type RealtimeSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  DefaultEventsMap,
  SocketData
>;
