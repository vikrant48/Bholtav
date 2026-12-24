import {
  base32Decode,
  base32Encode,
  hotp,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from './totp.js';

// RFC 6238 appendix B: SHA-1 seed "12345678901234567890" (8-digit codes; ours are the last 6).
const SEED = Buffer.from('12345678901234567890', 'ascii');
const VECTORS: readonly [number, string][] = [
  [59, '94287082'],
  [1_111_111_109, '07081804'],
  [1_111_111_111, '14050471'],
  [1_234_567_890, '89005924'],
  [2_000_000_000, '69279037'],
  [20_000_000_000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(VECTORS)('matches the test vector at T=%i', (time, expected) => {
    expect(totpCode(SEED, time, 8)).toBe(expected);
    expect(totpCode(SEED, time)).toBe(expected.slice(-6));
  });

  it('matches the RFC 4226 HOTP vectors', () => {
    expect(hotp(SEED, 0)).toBe('755224');
    expect(hotp(SEED, 9)).toBe('520489');
  });

  it('accepts one step of drift each way, not two', () => {
    const now = 1_700_000_000;
    const step = totpStep(now);
    expect(verifyTotp(SEED, totpCode(SEED, now - 30), now, null)).toBe(step - 1);
    expect(verifyTotp(SEED, totpCode(SEED, now + 30), now, null)).toBe(step + 1);
    expect(verifyTotp(SEED, totpCode(SEED, now - 60), now, null)).toBeNull();
    expect(verifyTotp(SEED, totpCode(SEED, now + 60), now, null)).toBeNull();
  });

  it('refuses a replayed code and codes of older steps', () => {
    const now = 1_700_000_000;
    const code = totpCode(SEED, now);
    const used = verifyTotp(SEED, code, now, null);
    expect(used).toBe(totpStep(now));
    expect(verifyTotp(SEED, code, now + 5, used)).toBeNull();
    expect(verifyTotp(SEED, totpCode(SEED, now - 30), now, used)).toBeNull();
    expect(verifyTotp(SEED, totpCode(SEED, now + 30), now + 30, used)).toBe(totpStep(now) + 1);
  });

  it('refuses malformed codes', () => {
    expect(verifyTotp(SEED, '12345', 59, null)).toBeNull();
    expect(verifyTotp(SEED, 'abcdef', 59, null)).toBeNull();
  });
});

describe('base32 and otpauth URI', () => {
  it('round-trips (RFC 4648 vector)', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode(base32Encode(SEED))).toEqual(SEED);
  });

  it('builds the key URI of the authenticator app', () => {
    const uri = otpauthUri(SEED, 'ops@example.com');
    expect(uri).toMatch(/^otpauth:\/\/totp\/Bhavbol%20Admin:ops%40example\.com\?/);
    expect(new URL(uri).searchParams.get('secret')).toBe(base32Encode(SEED));
    expect(new URL(uri).searchParams.get('digits')).toBe('6');
  });
});
