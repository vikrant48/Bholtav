import { useEffect, useState } from 'react';

/** How often countdowns refresh (they show minutes). */
const DEFAULT_INTERVAL_MS = 15_000;

/** The current time, refreshed every `intervalMs` while `active` (offer and reservation countdowns). */
export function useNow(active: boolean, intervalMs: number = DEFAULT_INTERVAL_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [active, intervalMs]);
  return now;
}
