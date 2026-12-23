import { describe, expect, it } from '@jest/globals';
import { ApiRequestError } from '@/lib/api-error';
import { ActionKeys } from './action-keys';

function keys() {
  let n = 0;
  return new ActionKeys(() => {
    n += 1;
    return `key-${String(n)}`;
  });
}

describe('ActionKeys', () => {
  it('reuses the key of the same action after a network failure', () => {
    const ring = keys();
    expect(ring.keyFor('accept')).toBe('key-1');
    ring.settled('accept', new ApiRequestError(undefined, undefined));
    expect(ring.keyFor('accept')).toBe('key-1');
    ring.settled('accept', new TypeError('Network request failed'));
    expect(ring.keyFor('accept')).toBe('key-1');
  });

  it('uses a new key once the server answered', () => {
    const ring = keys();
    ring.keyFor('accept');
    ring.settled('accept', new ApiRequestError({ message: 'offer.expired' }, 409));
    expect(ring.keyFor('accept')).toBe('key-2');
    ring.settled('accept');
    expect(ring.keyFor('accept')).toBe('key-3');
  });

  it('gives different actions different keys', () => {
    const ring = keys();
    expect(ring.keyFor('a')).not.toBe(ring.keyFor('b'));
  });
});
