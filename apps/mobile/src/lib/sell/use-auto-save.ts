import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

type TimerRef = RefObject<ReturnType<typeof setTimeout> | null>;

/** Read through a call so TypeScript does not keep a narrowed value across awaits. */
function isSet(flag: RefObject<boolean>): boolean {
  return flag.current;
}

function cancelTimer(timer: TimerRef): void {
  if (timer.current !== null) {
    clearTimeout(timer.current);
    timer.current = null;
  }
}

/** Wait after the last change before saving. */
export const AUTO_SAVE_DELAY_MS = 800;

/**
 * - `idle`: nothing saved yet in this session, nothing waiting;
 * - `pending`: a change waits for the debounce (or for the save in flight);
 * - `saving`: a save is in flight;
 * - `saved`: every change so far is saved;
 * - `error`: the last save failed (the changes are kept and sent again on the next change,
 *   `retry` or `flush`).
 */
export type AutoSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface UseAutoSaveOptions {
  /** Anything whose change (by identity) means there is something new to save, e.g. the edits. */
  value: unknown;
  /** Off: changes are not saved automatically (`flush` still saves). */
  enabled: boolean;
  /**
   * Sends the current changes (read them from refs, so the latest values are sent). Resolves true
   * when something was saved, false when there was nothing to save; rejects when saving failed.
   * Never called while a previous call is still running.
   */
  save: () => Promise<boolean>;
  delayMs?: number;
}

export interface AutoSave {
  status: AutoSaveStatus;
  /** What the last failed save threw (null after a successful save). */
  error: unknown;
  /**
   * Saves now: cancels the debounce, waits for a save in flight, then sends what is left.
   * Resolves true when everything is saved, false when saving failed.
   */
  flush: () => Promise<boolean>;
  /** Tries a failed save again. */
  retry: () => void;
}

/**
 * Auto-save for the sell wizard: debounced (800 ms after the last change), one request at a time,
 * and the latest values win (changes made while a save is in flight are sent right after it).
 */
export function useAutoSave({
  value,
  enabled,
  save,
  delayMs = AUTO_SAVE_DELAY_MS,
}: UseAutoSaveOptions): AutoSave {
  const [status, setStatus] = useState<AutoSaveStatus>('idle');
  const [error, setError] = useState<unknown>(null);

  const saveRef = useRef(save);
  useLayoutEffect(() => {
    saveRef.current = save;
  });

  const timer: TimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  /** Changes not sent yet (or sent by a save that failed). */
  const dirty = useRef(false);
  const savedOnce = useRef(false);
  const lastOk = useRef(true);
  const previousValue = useRef(value);

  /**
   * Sends the changes, one request at a time. `all`: keep going until everything is saved (a
   * flush); otherwise changes made meanwhile wait for their own debounce, unless it already ran
   * out while the request was in flight.
   */
  const run = useCallback(async (all: boolean): Promise<boolean> => {
    for (;;) {
      if (all) cancelTimer(timer);
      const running = inFlight.current;
      if (running !== null) {
        await running;
        continue;
      }
      if (!dirty.current) return lastOk.current;

      dirty.current = false;
      setStatus('saving');
      const attempt = (async () => {
        try {
          const sent = await saveRef.current();
          if (sent) savedOnce.current = true;
          lastOk.current = true;
          setError(null);
          if (dirty.current) setStatus('pending');
          else setStatus(savedOnce.current ? 'saved' : 'idle');
          return true;
        } catch (caught) {
          // Keep the changes: they go out with the next save.
          dirty.current = true;
          lastOk.current = false;
          setError(caught);
          setStatus('error');
          return false;
        } finally {
          inFlight.current = null;
        }
      })();
      inFlight.current = attempt;
      if (!(await attempt)) return false;
      if (!isSet(dirty)) return true;
      if (!all && timer.current !== null) return true;
    }
  }, []);

  // A change shows as "pending" at once; the effect below starts its debounce.
  const [shownValue, setShownValue] = useState(value);
  if (!Object.is(shownValue, value)) {
    setShownValue(value);
    if (enabled) setStatus((current) => (current === 'saving' ? current : 'pending'));
  }

  useEffect(() => {
    if (Object.is(previousValue.current, value)) return;
    previousValue.current = value;
    if (!enabled) return;
    dirty.current = true;
    cancelTimer(timer);
    timer.current = setTimeout(() => {
      timer.current = null;
      // While a save is in flight, the changes go right after it (see `run`).
      if (inFlight.current === null) void run(false);
    }, delayMs);
  }, [value, enabled, delayMs, run]);

  // Leaving the screen: send what is still waiting (best effort).
  useEffect(
    () => () => {
      const waiting = timer.current !== null;
      cancelTimer(timer);
      if (waiting && dirty.current) void run(true);
    },
    [run],
  );

  const flush = useCallback(() => run(true), [run]);
  const retry = useCallback(() => {
    void run(true);
  }, [run]);

  return { status, error, flush, retry };
}
