'use client';

import { ADMIN_SESSION_IDLE_MINUTES } from '@bholtav/validation';
import { useEffect, useRef } from 'react';

/** localStorage key with the last user activity in any tab (ms since epoch). */
export const LAST_ACTIVITY_KEY = 'bholtav_admin_last_activity';

export const IDLE_LIMIT_MS = ADMIN_SESSION_IDLE_MINUTES * 60_000;

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
/** Activity is written at most this often. */
const WRITE_EVERY_MS = 15_000;
const CHECK_EVERY_MS = 30_000;

/** Whether the panel has been idle too long (`lastActivity` from any tab). */
export function isIdle(lastActivity: number, now: number, limitMs = IDLE_LIMIT_MS): boolean {
  return now - lastActivity >= limitMs;
}

function readShared(): number | null {
  try {
    const value = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeShared(value: number): void {
  try {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(value));
  } catch {
    // Storage disabled: this tab's own timer still works.
  }
}

/**
 * Signs out after ADMIN_SESSION_IDLE_MINUTES (30) without user activity in any tab of the panel.
 * The server enforces the same limit on refresh; this timer only makes the screen follow it.
 */
export function useIdleSignOut(enabled: boolean, onIdle: () => void): void {
  const onIdleRef = useRef(onIdle);
  useEffect(() => {
    onIdleRef.current = onIdle;
  }, [onIdle]);

  useEffect(() => {
    if (!enabled) return undefined;
    let last = Date.now();
    let written = 0;
    writeShared(last);
    const onActivity = () => {
      last = Date.now();
      if (last - written >= WRITE_EVERY_MS) {
        written = last;
        writeShared(last);
      }
    };
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true });
    }
    const timer = window.setInterval(() => {
      const shared = readShared();
      const latest = shared === null ? last : Math.max(last, shared);
      if (isIdle(latest, Date.now())) onIdleRef.current();
    }, CHECK_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
    };
  }, [enabled]);
}
