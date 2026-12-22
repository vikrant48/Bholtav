'use client';

import { useEffect, useRef, useState } from 'react';

/** Whole seconds from `now` until `until` (epoch ms), never negative. */
export function secondsUntil(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * Live countdown to `until` (epoch ms): re-renders while seconds remain, stops at 0.
 * Changing `until` (e.g. after a resend) restarts it. `now` may be a new function on every
 * render: only the latest one is used, and it never restarts the timers (otherwise each tick's
 * re-render would schedule new timers, and a finished countdown would leave timers behind).
 */
export function useCountdown(until: number, now: () => number = Date.now): number {
  const [remaining, setRemaining] = useState(() => secondsUntil(until, now()));
  const nowRef = useRef(now);

  useEffect(() => {
    nowRef.current = now;
  });

  useEffect(() => {
    const tick = () => {
      const left = secondsUntil(until, nowRef.current());
      setRemaining(left);
      return left;
    };
    // First update on the next task, then every 250 ms so the display never lags a second.
    const first = setTimeout(tick, 0);
    const interval = setInterval(() => {
      if (tick() === 0) clearInterval(interval);
    }, 250);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [until]);

  return remaining;
}
