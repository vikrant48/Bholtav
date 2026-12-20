// Test helper: a stand-in for XMLHttpRequest (uploads to storage and Mux go through XHR for
// progress events). Install it with vi.stubGlobal; undo with vi.unstubAllGlobals.
import { vi } from 'vitest';

/** How a fake request ends: an HTTP status or a network error. */
export type FakeXhrOutcome = number | 'network-error';

export interface FakeXhrRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  aborted: boolean;
}

/**
 * Replaces the global XMLHttpRequest. Each request reports progress (50%, 100%) and then ends
 * with the next outcome (the last one repeats). Returns the recorded requests.
 */
export function installFakeXhr(...outcomes: FakeXhrOutcome[]): { requests: FakeXhrRequest[] } {
  const requests: FakeXhrRequest[] = [];
  class FakeXhr {
    status = 0;
    readonly upload: {
      onprogress:
        ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
    } = { onprogress: null };
    onload: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    ontimeout: ((event: unknown) => void) | null = null;
    private readonly request: FakeXhrRequest = {
      method: '',
      url: '',
      headers: {},
      body: undefined,
      aborted: false,
    };

    open(method: string, url: string): void {
      this.request.method = method;
      this.request.url = url;
    }

    setRequestHeader(name: string, value: string): void {
      this.request.headers[name] = value;
    }

    send(body: unknown): void {
      this.request.body = body;
      const outcome = outcomes[Math.min(requests.length, outcomes.length - 1)] ?? 204;
      requests.push(this.request);
      setTimeout(() => {
        if (this.request.aborted) return;
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 2, total: 2 });
        if (outcome === 'network-error') {
          this.onerror?.({});
          return;
        }
        this.status = outcome;
        this.onload?.({});
      }, 0);
    }

    abort(): void {
      this.request.aborted = true;
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return { requests };
}
