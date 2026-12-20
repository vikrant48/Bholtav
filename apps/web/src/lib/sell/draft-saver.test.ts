import type { MyListing } from '@bholtav/api-client';
import type { ListingPatch } from '@bholtav/validation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeListing } from '@/test-utils/listings';
import { AUTO_SAVE_DEBOUNCE_MS, DraftSaver, type SaveOutcome } from './draft-saver';
import { validateListingPatch } from './wizard-listing';

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A fake server: applies a patch the way the API stores it (text trimmed, blank = null). */
function applyPatch(listing: MyListing, patch: ListingPatch): MyListing {
  const next: Record<string, unknown> = { ...listing };
  for (const [key, value] of Object.entries(patch)) {
    next[key] = typeof value === 'string' ? value.trim() || null : value;
  }
  return next as unknown as MyListing;
}

interface SetupOptions {
  autoSave?: boolean;
  save?: (patch: ListingPatch) => Promise<SaveOutcome<MyListing>>;
}

function setup(options: SetupOptions = {}) {
  let server = makeListing();
  const save = vi.fn(
    options.save ??
      ((patch: ListingPatch) => {
        server = applyPatch(server, patch);
        return Promise.resolve<SaveOutcome<MyListing>>({ ok: true, listing: server });
      }),
  );
  const saver = new DraftSaver<MyListing>({
    initial: server,
    autoSave: options.autoSave ?? true,
    save,
    validate: (patch, values) => validateListingPatch(patch, values, null),
  });
  const statuses: string[] = [];
  saver.subscribe(() => {
    const status = saver.getSnapshot().status;
    if (statuses.at(-1) !== status) statuses.push(status);
  });
  return { saver, save, statuses };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('DraftSaver (auto-save)', () => {
  it('waits for the debounce after the last edit and sends only the changed fields', async () => {
    const { saver, save, statuses } = setup();
    saver.edit({ title: 'iP' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS - 1);
    saver.edit({ title: 'iPhone' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS - 1);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getSnapshot().status).toBe('pending');

    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ title: 'iPhone' });
    expect(saver.getSnapshot().status).toBe('saved');
    expect(saver.getSnapshot().saved.title).toBe('iPhone');
    expect(saver.getSnapshot().dirty).toBe(false);
    expect(statuses).toEqual(['pending', 'saving', 'saved']);
  });

  it('keeps one request in flight and then sends the latest values', async () => {
    const first = deferred<SaveOutcome<MyListing>>();
    let server = makeListing();
    let calls = 0;
    const save = vi.fn((patch: ListingPatch) => {
      calls += 1;
      if (calls === 1) {
        return first.promise.then((outcome) => {
          server = applyPatch(server, patch);
          return outcome.ok ? { ok: true as const, listing: server } : outcome;
        });
      }
      server = applyPatch(server, patch);
      return Promise.resolve<SaveOutcome<MyListing>>({ ok: true, listing: server });
    });
    const { saver } = setup({ save });

    saver.edit({ title: 'First title' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.getSnapshot().status).toBe('saving');

    saver.edit({ pricePaise: 250_000 });
    saver.edit({ title: 'Second title' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 3);
    // Still waiting for the first answer: no second request yet.
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.getSnapshot().status).toBe('saving');
    expect(saver.getSnapshot().values.title).toBe('Second title');

    first.resolve({ ok: true, listing: makeListing() });
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0]).toEqual({ title: 'Second title', pricePaise: 250_000 });
    expect(saver.getSnapshot().status).toBe('saved');
  });

  it('does not save again when the server stores a normalised value', async () => {
    const { saver, save } = setup();
    saver.edit({ title: '  iPhone 13  ' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 5);
    expect(save).toHaveBeenCalledTimes(1);
    // The form keeps what the seller typed.
    expect(saver.getSnapshot().values.title).toBe('  iPhone 13  ');
    expect(saver.getSnapshot().status).toBe('saved');
  });

  it('does not loop when the server keeps a different value than sent', async () => {
    const listing = makeListing();
    const save = vi.fn(() => Promise.resolve<SaveOutcome<MyListing>>({ ok: true, listing }));
    const { saver } = setup({ save });
    saver.edit({ locality: 'Indiranagar' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 5);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.getSnapshot().status).toBe('saved');
    await expect(saver.flush()).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when an edit goes back to the saved value', async () => {
    const { saver, save } = setup();
    saver.edit({ title: 'Something' });
    saver.edit({ title: '' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 2);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getSnapshot().status).toBe('idle');
    expect(saver.getSnapshot().dirty).toBe(false);
  });

  it('keeps the local values and shows the field errors of a 400', async () => {
    const { saver, save } = setup({
      save: () =>
        Promise.resolve({
          ok: false,
          key: 'validation.invalid',
          fields: { 'details.ram': 'validation.attribute.too_large' },
        }),
    });
    saver.edit({ details: { ram: 512 } });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    const snapshot = saver.getSnapshot();
    expect(save).toHaveBeenCalledTimes(1);
    expect(snapshot.status).toBe('error');
    expect(snapshot.errorKey).toBe('validation.invalid');
    expect(snapshot.fieldErrors).toEqual({ 'details.ram': 'validation.attribute.too_large' });
    expect(snapshot.values.details).toEqual({ ram: 512 });
    expect(snapshot.dirty).toBe(true);

    // Editing the field clears its server error and schedules a new save.
    saver.edit({ details: { ram: 8 } });
    expect(saver.getSnapshot().fieldErrors).toEqual({});
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('leaves fields that fail the client-side checks out of the request', async () => {
    const { saver, save } = setup();
    saver.edit({ title: 'Bicycle', purchaseYear: 3000 });
    expect(saver.getSnapshot().fieldErrors).toEqual({
      purchaseYear: 'validation.listing.purchase_year_invalid',
    });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenCalledWith({ title: 'Bicycle' });
    expect(saver.getSnapshot().status).toBe('invalid');
    expect(saver.getSnapshot().dirty).toBe(true);

    saver.edit({ purchaseYear: 2021 });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).toHaveBeenLastCalledWith({ purchaseYear: 2021 });
    expect(saver.getSnapshot().status).toBe('saved');
  });

  it('keeps a hidden minimum above the asking price local', async () => {
    const { saver, save } = setup();
    saver.edit({ pricePaise: 100_000, minPricePaise: 200_000 });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getSnapshot().fieldErrors.minPricePaise).toBe(
      'validation.listing.min_price_above_price',
    );
    expect(saver.getSnapshot().status).toBe('invalid');
  });

  it('flush saves at once and resolves true when everything is saved', async () => {
    const { saver, save } = setup();
    saver.edit({ description: 'Barely used, comes with the charger and the box.' });
    const flushed = saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    await expect(flushed).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    // The debounce timer was cancelled.
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saver.hasUnsavedChanges).toBe(false);
  });

  it('flush waits for the request in flight and includes newer edits', async () => {
    const first = deferred<SaveOutcome<MyListing>>();
    let calls = 0;
    const save = vi.fn((patch: ListingPatch) =>
      ++calls === 1
        ? first.promise
        : Promise.resolve<SaveOutcome<MyListing>>({
            ok: true,
            listing: applyPatch(makeListing({ title: 'One' }), patch),
          }),
    );
    const { saver } = setup({ save });
    saver.edit({ title: 'One' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    saver.edit({ condition: 'good' });
    expect(saver.hasUnsavedChanges).toBe(true);
    const flushed = saver.flush();
    first.resolve({ ok: true, listing: makeListing({ title: 'One' }) });
    await vi.advanceTimersByTimeAsync(0);
    await expect(flushed).resolves.toBe(true);
    expect(save.mock.calls.map((call) => call[0])).toEqual([
      { title: 'One' },
      { condition: 'good' },
    ]);
  });

  it('reports a failed flush, and retry sends the same changes again', async () => {
    let fail = true;
    const save = vi.fn((patch: ListingPatch) =>
      Promise.resolve<SaveOutcome<MyListing>>(
        fail
          ? { ok: false, key: 'common.error.network', fields: {} }
          : { ok: true, listing: applyPatch(makeListing(), patch) },
      ),
    );
    const { saver } = setup({ save });
    saver.edit({ title: 'Table' });
    const flushed = saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    await expect(flushed).resolves.toBe(false);
    expect(saver.getSnapshot().status).toBe('error');
    expect(saver.getSnapshot().errorKey).toBe('common.error.network');

    fail = false;
    const retried = saver.retry();
    await vi.advanceTimersByTimeAsync(0);
    await expect(retried).resolves.toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({ title: 'Table' });
    expect(saver.getSnapshot().status).toBe('saved');
  });

  it('treats a thrown save as a network error', async () => {
    const { saver } = setup({ save: () => Promise.reject(new TypeError('offline')) });
    saver.edit({ title: 'Lamp' });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(saver.getSnapshot().status).toBe('error');
    expect(saver.getSnapshot().errorKey).toBe('common.error.network');
  });

  it('uses the replaced validator (e.g. once the category fields are known)', async () => {
    const { saver, save } = setup();
    saver.setValidator((patch): Readonly<Record<string, string>> =>
      patch.details === undefined ? {} : { 'details.ram': 'validation.attribute.too_large' },
    );
    saver.edit({ details: { ram: 512 } });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getSnapshot().fieldErrors).toEqual({
      'details.ram': 'validation.attribute.too_large',
    });
  });

  it('stops after dispose', async () => {
    const { saver, save } = setup();
    saver.edit({ title: 'Chair' });
    saver.dispose();
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 2);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('DraftSaver (edit mode)', () => {
  it('waits for flush ("Save changes") instead of saving by itself', async () => {
    const { saver, save } = setup({ autoSave: false });
    saver.edit({ pricePaise: 300_000 });
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_DEBOUNCE_MS * 10);
    expect(save).not.toHaveBeenCalled();
    expect(saver.getSnapshot().status).toBe('pending');
    expect(saver.getSnapshot().dirty).toBe(true);

    const flushed = saver.flush();
    await vi.advanceTimersByTimeAsync(0);
    await expect(flushed).resolves.toBe(true);
    expect(save).toHaveBeenCalledWith({ pricePaise: 300_000 });
    expect(saver.getSnapshot().dirty).toBe(false);
  });

  it('discard drops the unsaved edits', () => {
    const { saver } = setup({ autoSave: false });
    saver.edit({ title: 'Changed' });
    saver.discard();
    expect(saver.getSnapshot().values.title).toBeNull();
    expect(saver.getSnapshot().dirty).toBe(false);
    expect(saver.getSnapshot().status).toBe('idle');
  });
});
