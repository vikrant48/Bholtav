import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AUTO_SAVE_DELAY_MS, useAutoSave } from './use-auto-save';

/** A save whose result the test decides. */
function deferredSave() {
  const calls: { resolve: (sent: boolean) => void; reject: (error: unknown) => void }[] = [];
  const save = jest.fn(
    () =>
      new Promise<boolean>((resolve, reject) => {
        calls.push({ resolve, reject });
      }),
  );
  return { save, calls };
}

interface Props {
  value: unknown;
  enabled: boolean;
}

async function renderAutoSave(
  save: () => Promise<boolean>,
  initial: Props = { value: 0, enabled: true },
) {
  return renderHook(({ value, enabled }: Props) => useAutoSave({ value, enabled, save }), {
    initialProps: initial,
  });
}

async function advance(ms: number) {
  await act(() => {
    jest.advanceTimersByTime(ms);
  });
}

/** Lets resolved promises run their callbacks (a few chained steps). */
async function settle() {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) await Promise.resolve();
  });
}

describe('useAutoSave', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not save the first value', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { result } = await renderAutoSave(save);
    await advance(AUTO_SAVE_DELAY_MS * 2);
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('saves once, 800 ms after the last of several quick changes', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { result, rerender } = await renderAutoSave(save);

    await rerender({ value: 1, enabled: true });
    expect(result.current.status).toBe('pending');
    await advance(500);
    await rerender({ value: 2, enabled: true });
    await advance(500);
    await rerender({ value: 3, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS - 1);
    expect(save).not.toHaveBeenCalled();

    await advance(1);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('saved');
  });

  it('shows "saving" while the request is in flight', async () => {
    const { save, calls } = deferredSave();
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    expect(result.current.status).toBe('saving');
    await act(() => {
      calls[0]?.resolve(true);
    });
    await settle();
    expect(result.current.status).toBe('saved');
  });

  it('never sends two requests at once; changes made meanwhile go right after', async () => {
    const { save, calls } = deferredSave();
    const { result, rerender } = await renderAutoSave(save);

    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(1);

    // A change while the first save is in flight: its debounce runs out, but it waits.
    await rerender({ value: 2, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS * 3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('saving');

    await act(() => {
      calls[0]?.resolve(true);
    });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);

    await act(() => {
      calls[1]?.resolve(true);
    });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('saved');
  });

  it('keeps waiting for the debounce of a change made during a save that ends early', async () => {
    const { save, calls } = deferredSave();
    const { rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    await rerender({ value: 2, enabled: true });
    await act(() => {
      calls[0]?.resolve(true);
    });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    await advance(AUTO_SAVE_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('reports a failed save and tries again on retry', async () => {
    const { save, calls } = deferredSave();
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    const failure = new Error('offline');
    await act(() => {
      calls[0]?.reject(failure);
    });
    await settle();
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe(failure);

    await act(() => {
      result.current.retry();
    });
    expect(save).toHaveBeenCalledTimes(2);
    await act(() => {
      calls[1]?.resolve(true);
    });
    await settle();
    expect(result.current.status).toBe('saved');
    expect(result.current.error).toBeNull();
  });

  it('sends the changes of a failed save with the next change', async () => {
    const { save, calls } = deferredSave();
    const { rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    await act(() => {
      calls[0]?.reject(new Error('offline'));
    });
    await settle();
    await rerender({ value: 2, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('flush saves at once, without waiting for the debounce', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.flush();
    });
    expect(saved).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    // The debounce was cancelled: no second save.
    await advance(AUTO_SAVE_DELAY_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('flush waits for the save in flight and then sends the latest changes', async () => {
    const { save, calls } = deferredSave();
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    await rerender({ value: 2, enabled: true });

    let flushed: Promise<boolean> | undefined;
    await act(() => {
      flushed = result.current.flush();
    });
    expect(save).toHaveBeenCalledTimes(1);
    await act(() => {
      calls[0]?.resolve(true);
    });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    await act(() => {
      calls[1]?.resolve(true);
    });
    await expect(flushed).resolves.toBe(true);
  });

  it('flush resolves false when saving fails', async () => {
    const save = jest.fn(() => Promise.reject(new Error('offline')));
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.flush();
    });
    expect(saved).toBe(false);
    expect(result.current.status).toBe('error');
  });

  it('flush with nothing to save resolves true without saving', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { result } = await renderAutoSave(save);
    await expect(result.current.flush()).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('goes back to idle when there was nothing to send', async () => {
    const save = jest.fn(() => Promise.resolve(false));
    const { result, rerender } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await advance(AUTO_SAVE_DELAY_MS);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
  });

  it('does not save automatically when disabled (edit mode)', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { result, rerender } = await renderAutoSave(save, { value: 0, enabled: false });
    await rerender({ value: 1, enabled: false });
    await advance(AUTO_SAVE_DELAY_MS * 2);
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('sends a waiting change when the screen closes', async () => {
    const save = jest.fn(() => Promise.resolve(true));
    const { rerender, unmount } = await renderAutoSave(save);
    await rerender({ value: 1, enabled: true });
    await unmount();
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
