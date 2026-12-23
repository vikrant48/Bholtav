import type { ChatMessage, Client, Media } from '@bholtav/api-client';
import { ChatErrorCode } from '@bholtav/validation';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ApiRequestError } from '@/lib/api-error';
import type { PickedPhoto } from '@/lib/photo-picker';
import { sendChatMessage } from './queries';

/** A message on its way: shown at once (optimistic) and replaced by the saved one. */
export interface PendingMessage {
  /** Also the `Idempotency-Key`: a retry sends the same key, so it is never saved twice. */
  readonly key: string;
  readonly kind: 'text' | 'image';
  readonly text: string | null;
  readonly photo: PickedPhoto | null;
  /** The uploaded photo, once ready (a retry then only sends the message). */
  readonly mediaId: string | null;
  /** Upload progress of a photo (0..1), or null. */
  readonly progress: number | null;
  readonly status: 'sending' | 'failed';
  /** Translated reason of the failure. */
  readonly error: string | null;
  readonly createdAt: string;
}

export interface SendQueueOptions {
  client: Client;
  conversationId: string;
  /** A new unique key (UUID). */
  newKey: () => string;
  uploadPhoto: (
    client: Client,
    photo: PickedPhoto,
    onProgress: (fraction: number) => void,
  ) => Promise<Media>;
  /** The saved message (put it into the caches). */
  onSent: (message: ChatMessage) => void;
  /** The server refused a text for its contact details: give the text back to the composer. */
  onContactBlocked: (text: string) => void;
  /** Translated text of any send or upload error. */
  describeError: (error: unknown) => string;
}

function isContactBlocked(error: unknown): boolean {
  if (!(error instanceof ApiRequestError) || error.status !== 400) return false;
  const body = error.body;
  return (
    typeof body === 'object' &&
    body !== null &&
    'message' in body &&
    body.message === ChatErrorCode.ContactDetailsBlocked
  );
}

/**
 * Sending messages of one chat: each send shows a pending bubble right away, is sent with its own
 * `Idempotency-Key`, and on failure stays as a "Not sent" bubble that can be retried (same key)
 * or removed. Photos are uploaded first (with progress), then sent as an image message.
 */
export function useSendQueue(options: SendQueueOptions) {
  const [pending, setPending] = useState<readonly PendingMessage[]>([]);
  const latest = useRef(options);
  // The newest options for sends started later (refs are not written during render).
  useLayoutEffect(() => {
    latest.current = options;
  });
  const items = useRef(new Map<string, PendingMessage>());

  const update = useCallback((key: string, patch: Partial<PendingMessage> | null) => {
    const current = items.current.get(key);
    if (current === undefined) return;
    if (patch === null) items.current.delete(key);
    else items.current.set(key, { ...current, ...patch });
    setPending([...items.current.values()]);
  }, []);

  const run = useCallback(
    async (key: string) => {
      const item = items.current.get(key);
      if (item === undefined) return;
      const { client, conversationId, uploadPhoto, onSent, onContactBlocked, describeError } =
        latest.current;
      update(key, { status: 'sending', error: null });
      try {
        let mediaId = item.mediaId;
        if (item.kind === 'image' && mediaId === null && item.photo !== null) {
          update(key, { progress: 0 });
          const media = await uploadPhoto(client, item.photo, (fraction) => {
            update(key, { progress: fraction });
          });
          mediaId = media.id;
          update(key, { mediaId, progress: null });
        }
        const message = await sendChatMessage(
          client,
          conversationId,
          item.kind === 'text'
            ? { type: 'text', text: item.text ?? '' }
            : { type: 'image', mediaId: mediaId ?? '' },
          key,
        );
        onSent(message);
        update(key, null);
      } catch (error) {
        if (item.kind === 'text' && isContactBlocked(error)) {
          update(key, null);
          onContactBlocked(item.text ?? '');
          return;
        }
        update(key, {
          status: 'failed',
          progress: null,
          error: describeError(error),
        });
      }
    },
    [update],
  );

  const add = useCallback(
    (item: Omit<PendingMessage, 'key' | 'status' | 'error' | 'createdAt' | 'progress'>) => {
      const key = latest.current.newKey();
      items.current.set(key, {
        ...item,
        key,
        status: 'sending',
        error: null,
        progress: null,
        createdAt: new Date().toISOString(),
      });
      setPending([...items.current.values()]);
      void run(key);
    },
    [run],
  );

  const sendText = useCallback(
    (text: string) => {
      add({ kind: 'text', text, photo: null, mediaId: null });
    },
    [add],
  );

  const sendPhoto = useCallback(
    (photo: PickedPhoto) => {
      add({ kind: 'image', text: null, photo, mediaId: null });
    },
    [add],
  );

  const retry = useCallback(
    (key: string) => {
      void run(key);
    },
    [run],
  );

  const discard = useCallback(
    (key: string) => {
      update(key, null);
    },
    [update],
  );

  return { pending, sendText, sendPhoto, retry, discard };
}
