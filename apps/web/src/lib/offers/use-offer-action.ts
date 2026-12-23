'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { newIdempotencyKey } from './offers';

/** Codes of a request that may never have reached the server (then the same key is reused). */
const UNSENT_CODES: ReadonlySet<string> = new Set([
  'common.error.network',
  'common.error.offline_session',
  'common.error.unexpected',
]);

/**
 * `Idempotency-Key`s for offer actions: the same action with the same body, retried after a
 * network failure, sends the same key (the server then acts at most once); anything else gets a
 * new key.
 */
export function useIdempotencyKeys() {
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  /** The key for this action and body. */
  const keyFor = useCallback((signature: string): string => {
    if (attempt.current?.signature === signature) return attempt.current.key;
    const key = newIdempotencyKey();
    attempt.current = { signature, key };
    return key;
  }, []);

  /** After an answer: forget the key unless the request may not have arrived. */
  const settle = useCallback((errorKey: string | null) => {
    if (errorKey === null || !UNSENT_CODES.has(errorKey)) attempt.current = null;
  }, []);

  return { keyFor, settle };
}

/** The current time (epoch ms), updated every `intervalMs` (countdowns in minutes). */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}
