// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { secondsUntil, useCountdown } from './useCountdown';

const START = Date.parse('2026-12-20T10:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useCountdown', () => {
  it('counts down once per second and stops at zero', () => {
    const { result } = renderHook(() => useCountdown(START + 3_000, () => Date.now()));
    expect(result.current).toBe(3);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(2);

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(result.current).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('restarts when the target changes', () => {
    const { result, rerender } = renderHook(({ until }) => useCountdown(until, () => Date.now()), {
      initialProps: { until: START + 1_000 },
    });
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(result.current).toBe(0);

    rerender({ until: Date.now() + 30_000 });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current).toBe(30);
  });

  it('rounds partial seconds up', () => {
    expect(secondsUntil(1_500, 0)).toBe(2);
    expect(secondsUntil(0, 10)).toBe(0);
  });
});
