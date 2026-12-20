import { describe, expect, it } from 'vitest';
import { createRawNonce, isAppleCancel, sha256Hex } from './apple';

describe('Sign in with Apple helpers', () => {
  it('creates a fresh 64-character hex nonce each time', () => {
    const a = createRawNonce();
    const b = createRawNonce();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it('hashes with SHA-256 as lowercase hex', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('recognises a closed popup as a cancel, not an error', () => {
    expect(isAppleCancel({ error: 'popup_closed_by_user' })).toBe(true);
    expect(isAppleCancel({ error: 'invalid_request' })).toBe(false);
    expect(isAppleCancel(new Error('x'))).toBe(false);
  });
});
