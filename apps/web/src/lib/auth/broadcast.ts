/** Sign-in state changes shared between tabs of this site. */
export type AuthEvent = 'signed-in' | 'signed-out';

export interface AuthBroadcast {
  post(event: AuthEvent): void;
  /** Returns an unsubscribe function. */
  listen(listener: (event: AuthEvent) => void): () => void;
  close(): void;
}

const CHANNEL_NAME = 'bholtav-auth';

function isAuthEvent(value: unknown): value is AuthEvent {
  return value === 'signed-in' || value === 'signed-out';
}

/** BroadcastChannel between tabs; does nothing where it is not available. */
export function createAuthBroadcast(): AuthBroadcast {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => undefined, listen: () => () => undefined, close: () => undefined };
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  return {
    post: (event) => {
      channel.postMessage(event);
    },
    listen: (listener) => {
      const onMessage = (message: MessageEvent<unknown>) => {
        if (isAuthEvent(message.data)) listener(message.data);
      };
      channel.addEventListener('message', onMessage);
      return () => {
        channel.removeEventListener('message', onMessage);
      };
    },
    close: () => {
      channel.close();
    },
  };
}
