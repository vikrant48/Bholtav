import type { ChatClientToServerEvents, ChatServerToClientEvents } from '@bholtav/validation';
import { io, type Socket } from 'socket.io-client';
import type { ChatSocketFactory } from './realtime';

/** How long to wait for the server to acknowledge a typing event. */
const ACK_TIMEOUT_MS = 5000;

/** The server's code in a refused handshake (`connect_error` with `data.code`). */
function connectErrorCode(error: Error): string | null {
  if (!('data' in error)) return null;
  const data: unknown = error.data;
  if (typeof data !== 'object' || data === null || !('code' in data)) return null;
  return typeof data.code === 'string' ? data.code : null;
}

/**
 * Real sockets: socket.io-client over WebSocket only (no long-polling, so the realtime servers need
 * no sticky sessions), with socket.io's own reconnection after network problems.
 */
export const socketIoFactory: ChatSocketFactory = ({ url, auth, handlers }) => {
  const socket: Socket<ChatServerToClientEvents, ChatClientToServerEvents> = io(url, {
    autoConnect: false,
    transports: ['websocket'],
    auth,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30_000,
    randomizationFactor: 0.5,
  });
  socket.on('connect', () => {
    handlers.onConnect();
  });
  socket.on('disconnect', (reason) => {
    handlers.onDisconnect(reason);
  });
  socket.on('connect_error', (error) => {
    handlers.onConnectError(connectErrorCode(error));
  });
  socket.io.on('reconnect_attempt', () => {
    handlers.onReconnectAttempt();
  });
  socket.on('chat:message', (payload) => {
    handlers.onMessage(payload);
  });
  socket.on('chat:read', (payload) => {
    handlers.onRead(payload);
  });
  socket.on('chat:typing', (payload) => {
    handlers.onTyping(payload);
  });
  socket.on('offer:updated', (payload) => {
    handlers.onOfferUpdated(payload);
  });
  socket.on('notification:created', (payload) => {
    handlers.onNotificationCreated(payload);
  });
  return {
    connect: () => {
      socket.connect();
    },
    close: () => {
      socket.removeAllListeners();
      socket.io.removeAllListeners();
      socket.disconnect();
    },
    get willRetry() {
      return socket.active;
    },
    sendTyping: async (payload) => {
      const response: unknown = await socket
        .timeout(ACK_TIMEOUT_MS)
        .emitWithAck('chat:typing', payload);
      return response;
    },
  };
};
