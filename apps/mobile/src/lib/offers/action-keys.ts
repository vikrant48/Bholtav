import { ApiRequestError } from '@/lib/api-error';

/**
 * `Idempotency-Key`s for offer actions: one key per action and body, reused when the same action
 * is sent again after a network failure (the server then answers the first request and changes
 * nothing). A fresh key is used once the server has answered (success or a refusal), because the
 * server replays its first answer for a reused key.
 */
export class ActionKeys {
  private readonly keys = new Map<string, string>();

  constructor(private readonly newKey: () => string) {}

  /** The key for this action (`signature` identifies the action and its body). */
  keyFor(signature: string): string {
    let key = this.keys.get(signature);
    if (key === undefined) {
      key = this.newKey();
      this.keys.set(signature, key);
    }
    return key;
  }

  /** The server answered: the next attempt gets a new key. */
  settled(signature: string, error?: unknown): void {
    const unanswered = error instanceof ApiRequestError && error.status === undefined;
    const network = error instanceof TypeError;
    if (unanswered || network) return;
    this.keys.delete(signature);
  }
}
