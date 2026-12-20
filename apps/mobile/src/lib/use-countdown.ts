import { useCallback, useEffect, useState } from 'react';

function secondsUntil(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/**
 * Seconds left until a deadline, updated every second (based on the clock, so a paused JS thread
 * does not make the timer drift). `restart(seconds)` starts a new countdown.
 */
export function useCountdown(initialSeconds: number): {
  secondsLeft: number;
  restart: (seconds: number) => void;
} {
  const [{ deadline, now }, setClock] = useState(() => {
    const start = Date.now();
    return { deadline: start + initialSeconds * 1000, now: start };
  });
  const secondsLeft = secondsUntil(deadline, now);
  const running = secondsLeft > 0;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setClock((clock) => ({ ...clock, now: Date.now() }));
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [running, deadline]);

  const restart = useCallback((seconds: number) => {
    const start = Date.now();
    setClock({ deadline: start + seconds * 1000, now: start });
  }, []);

  return { secondsLeft, restart };
}
