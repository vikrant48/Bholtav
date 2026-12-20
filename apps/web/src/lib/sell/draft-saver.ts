import {
  diffListingPatch,
  sellDraftValuesOf,
  type ListingPatch,
  type SavedSellListing,
  type SellDraftValues,
} from '@bholtav/validation';

/** Wait after the last edit before a draft is saved automatically. */
export const AUTO_SAVE_DEBOUNCE_MS = 800;

/**
 * - `idle`: nothing changed since the listing was loaded;
 * - `pending`: changes wait to be sent (auto-save: the debounce runs; edit mode: until "Save");
 * - `saving`: a request is in flight;
 * - `saved`: everything is saved;
 * - `error`: the last save failed (`errorKey`, and field errors for a 400);
 * - `invalid`: the only changes left fail the client-side checks (`fieldErrors`).
 */
export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'invalid';

/** What one save request returned. */
export type SaveOutcome<L> =
  | { readonly ok: true; readonly listing: L }
  | {
      readonly ok: false;
      /** Message key of the failure. */
      readonly key: string;
      /** Message key per field path (400 validation errors). */
      readonly fields: Readonly<Record<string, string>>;
    };

export interface DraftSaverSnapshot<L> {
  readonly status: SaveStatus;
  /** The listing as the server last returned it. */
  readonly saved: L;
  /** What the form shows: the saved values with the seller's edits on top. */
  readonly values: SellDraftValues;
  readonly errorKey: string | null;
  /** Client-side and server-side field errors (message key per path, e.g. `details.ram`). */
  readonly fieldErrors: Readonly<Record<string, string>>;
  /** True while some change is not saved yet (including changes that fail the checks). */
  readonly dirty: boolean;
}

export interface DraftSaverOptions<L extends SavedSellListing> {
  readonly initial: L;
  /** Drafts save by themselves; published listings wait for `flush()` ("Save changes"). */
  readonly autoSave: boolean;
  readonly debounceMs?: number;
  /** Sends one PATCH. Should not throw (a thrown error counts as a network failure). */
  readonly save: (patch: ListingPatch) => Promise<SaveOutcome<L>>;
  /**
   * Client-side checks of the patch about to be sent (and the values it leads to): message key
   * per field path. A field with an error is kept locally and left out of the request.
   */
  readonly validate?: DraftValidator;
}

/** Client-side checks: message key per field path of the patch about to be sent. */
export type DraftValidator = (
  patch: ListingPatch,
  values: SellDraftValues,
) => Readonly<Record<string, string>>;

function stableKey(patch: ListingPatch): string {
  return JSON.stringify(
    Object.keys(patch)
      .sort()
      .map((key) => [key, patch[key as keyof ListingPatch]]),
  );
}

function isEmpty(value: object): boolean {
  return Object.keys(value).length === 0;
}

/**
 * Saves the sell wizard's edits (brief §2: the wizard auto-saves the draft).
 *
 * The seller's edits are kept on top of the last saved listing; only the fields that differ are
 * sent (`diffListingPatch`). Auto-save waits `debounceMs` after the last edit, and only one request
 * is in flight at a time: edits made meanwhile are sent right after it (latest values win).
 * `flush()` saves now (step change, leaving the page, "Save changes") and tells whether everything
 * was saved. Failed saves keep the edits; `retry()` tries again.
 *
 * Framework-free so it can be tested with fake timers; `useDraftSaver` connects it to React.
 */
export class DraftSaver<L extends SavedSellListing> {
  private savedListing: L;
  private edits: Partial<SellDraftValues> = {};
  private status: SaveStatus = 'idle';
  private errorKey: string | null = null;
  private clientErrors: Readonly<Record<string, string>> = {};
  private serverErrors: Record<string, string> = {};
  private everSaved = false;
  /** A patch the server accepted without taking it over: never sent again (no save loop). */
  private stuckKey: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<boolean> | null = null;
  private disposed = false;
  private validate: DraftValidator | undefined;
  private readonly listeners = new Set<() => void>();
  private snapshot: DraftSaverSnapshot<L>;

  constructor(private readonly options: DraftSaverOptions<L>) {
    this.savedListing = options.initial;
    this.validate = options.validate;
    this.snapshot = this.buildSnapshot();
  }

  /** Replaces the client-side checks (e.g. once the category's fields are known). */
  setValidator(validate: DraftValidator | undefined): void {
    this.validate = validate;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): DraftSaverSnapshot<L> => this.snapshot;

  get values(): SellDraftValues {
    return { ...sellDraftValuesOf(this.savedListing), ...this.edits };
  }

  /** True while a change is not saved (or a save is still running). */
  get hasUnsavedChanges(): boolean {
    return this.running !== null || this.hasChanges();
  }

  /** Applies the seller's changes to the form and (in auto-save mode) schedules a save. */
  edit(changes: Partial<SellDraftValues>): void {
    if (this.disposed) return;
    this.edits = { ...this.edits, ...changes };
    this.stuckKey = null;
    // Server errors of the edited fields no longer apply.
    const edited = Object.keys(changes);
    this.serverErrors = Object.fromEntries(
      Object.entries(this.serverErrors).filter(
        ([path]) => !edited.some((field) => path === field || path.startsWith(`${field}.`)),
      ),
    );
    const { patch, errors } = this.check();
    this.clientErrors = errors;
    if (!this.hasChanges()) {
      this.cancelTimer();
      if (this.running === null) {
        this.status = this.everSaved ? 'saved' : 'idle';
        this.errorKey = null;
      }
    } else if (this.running === null) {
      this.status = isEmpty(patch) && !isEmpty(errors) ? 'invalid' : 'pending';
      this.errorKey = null;
    }
    if (this.options.autoSave && !isEmpty(patch)) this.schedule();
    this.emit();
  }

  /**
   * Saves every change now (waiting for a request in flight first). Resolves true when nothing is
   * left to save, false when a save failed or a change fails the checks.
   */
  async flush(): Promise<boolean> {
    this.cancelTimer();
    // A run that was finishing when this was called may not have seen the latest edits.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ok = await this.run();
      if (!ok || this.disposed) return false;
      if (isEmpty(this.sendable())) return isEmpty(this.check().errors);
    }
    return isEmpty(this.sendable());
  }

  /** Tries the failed save again. */
  retry(): Promise<boolean> {
    return this.flush();
  }

  /** Starts over from a listing the server returned elsewhere (e.g. after publishing). */
  reset(listing: L): void {
    this.cancelTimer();
    this.savedListing = listing;
    this.edits = {};
    this.clientErrors = {};
    this.serverErrors = {};
    this.errorKey = null;
    this.stuckKey = null;
    this.status = 'idle';
    this.emit();
  }

  /** Drops the edits that are not saved yet (edit mode: "Discard changes"). */
  discard(): void {
    this.reset(this.savedListing);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
    this.listeners.clear();
  }

  // ── Internals ─────────────────────────────────────────────────────────

  /** Read through a method so TypeScript does not keep a narrowed value across awaits. */
  private isDisposed(): boolean {
    return this.disposed;
  }

  private hasChanges(): boolean {
    const { patch, errors } = this.check();
    if (!isEmpty(errors)) return true;
    return !isEmpty(patch) && stableKey(patch) !== this.stuckKey;
  }

  /** The patch that may be sent: changed fields without client-side errors. */
  private sendable(): ListingPatch {
    const { patch } = this.check();
    return stableKey(patch) === this.stuckKey ? {} : patch;
  }

  private check(): { patch: ListingPatch; errors: Readonly<Record<string, string>> } {
    const full = diffListingPatch(this.savedListing, this.edits);
    const errors = this.validate?.(full, this.values) ?? {};
    if (isEmpty(errors)) return { patch: full, errors };
    const blocked = new Set(Object.keys(errors).map((path) => path.split('.')[0]));
    const patch = Object.fromEntries(
      Object.entries(full).filter(([key]) => !blocked.has(key)),
    ) as ListingPatch;
    return { patch, errors };
  }

  private schedule(): void {
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, this.options.debounceMs ?? AUTO_SAVE_DEBOUNCE_MS);
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** One save loop at a time; a running loop picks up newer edits by itself. */
  private run(): Promise<boolean> {
    if (this.running !== null) return this.running;
    const promise = this.loop().finally(() => {
      if (this.running === promise) this.running = null;
    });
    this.running = promise;
    return promise;
  }

  private async loop(): Promise<boolean> {
    // Let the caller store `running` before the loop can end.
    await Promise.resolve();
    for (;;) {
      if (this.disposed) return false;
      const { errors } = this.check();
      this.clientErrors = errors;
      const patch = this.sendable();
      if (isEmpty(patch)) {
        this.status = !isEmpty(errors) ? 'invalid' : this.everSaved ? 'saved' : 'idle';
        this.errorKey = null;
        this.emit();
        return isEmpty(errors);
      }
      const key = stableKey(patch);
      this.status = 'saving';
      this.errorKey = null;
      this.emit();
      let outcome: SaveOutcome<L>;
      try {
        outcome = await this.options.save(patch);
      } catch {
        outcome = { ok: false, key: 'common.error.network', fields: {} };
      }
      if (this.isDisposed()) return false;
      if (!outcome.ok) {
        this.status = 'error';
        this.errorKey = outcome.key;
        this.serverErrors = { ...outcome.fields };
        this.emit();
        return false;
      }
      this.savedListing = outcome.listing;
      this.everSaved = true;
      this.serverErrors = {};
      // The server kept a different value than sent (e.g. it normalises it): do not resend.
      const after = this.check().patch;
      this.stuckKey = !isEmpty(after) && stableKey(after) === key ? key : null;
    }
  }

  private buildSnapshot(): DraftSaverSnapshot<L> {
    return {
      status: this.status,
      saved: this.savedListing,
      values: this.values,
      errorKey: this.errorKey,
      fieldErrors: { ...this.clientErrors, ...this.serverErrors },
      dirty: this.hasChanges(),
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }
}
