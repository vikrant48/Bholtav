import type { XhrBody, XhrFactory, XhrLike, XhrProgressEvent } from '../send-with-progress.js';

/** How a fake request ends: a response status, a network error, or never (to test aborts). */
export type FakeXhrOutcome = number | 'network-error' | 'timeout' | 'hang';

/**
 * Test double for XMLHttpRequest (tests only; excluded from the build). Records what was sent,
 * reports progress in two steps and then finishes with the next outcome, asynchronously.
 */
export class FakeXhr implements XhrLike {
  method = '';
  url = '';
  readonly headers: Record<string, string> = {};
  body: XhrBody | undefined;
  aborted = false;
  status = 0;
  readonly upload: { onprogress: ((event: XhrProgressEvent) => void) | null } = {
    onprogress: null,
  };
  onload: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  ontimeout: ((event: unknown) => void) | null = null;

  constructor(private readonly outcome: FakeXhrOutcome) {}

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  send(body: XhrBody): void {
    this.body = body;
    const outcome = this.outcome;
    if (outcome === 'hang') return;
    setTimeout(() => {
      if (this.aborted) return;
      this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 200 });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 200, total: 200 });
      if (outcome === 'network-error') this.onerror?.({});
      else if (outcome === 'timeout') this.ontimeout?.({});
      else {
        this.status = outcome;
        this.onload?.({});
      }
    }, 0);
  }

  abort(): void {
    this.aborted = true;
  }
}

/** A factory handing out fakes with the given outcomes in order (the last one repeats). */
export function fakeXhrFactory(...outcomes: FakeXhrOutcome[]): XhrFactory & {
  readonly requests: FakeXhr[];
} {
  const requests: FakeXhr[] = [];
  const factory = () => {
    const xhr = new FakeXhr(outcomes[Math.min(requests.length, outcomes.length - 1)] ?? 204);
    requests.push(xhr);
    return xhr;
  };
  return Object.assign(factory, { requests });
}
