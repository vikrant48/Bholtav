import { createHmac } from 'node:crypto';
import { MUX_SIGNATURE_TOLERANCE_SECONDS, verifyMuxSignature } from './mux-signature.js';

const SECRET = 'whsec-test';
const NOW = 1_800_000_000;
const body = Buffer.from('{"type":"video.asset.ready","id":"evt"}');

function sign(timestamp: number, payload: Buffer = body, secret = SECRET): string {
  const digest = createHmac('sha256', secret)
    .update(`${String(timestamp)}.`)
    .update(payload)
    .digest('hex');
  return `t=${String(timestamp)},v1=${digest}`;
}

describe('verifyMuxSignature', () => {
  it('accepts a fresh signature over the exact body', () => {
    expect(verifyMuxSignature(sign(NOW), body, SECRET, NOW)).toBe(true);
    expect(verifyMuxSignature(sign(NOW - 60), body, SECRET, NOW)).toBe(true);
  });

  it('accepts any matching v1 signature (secret rotation)', () => {
    const header = `${sign(NOW, body, 'old-secret')},v1=${sign(NOW).split('v1=')[1] ?? ''}`;
    expect(verifyMuxSignature(header, body, SECRET, NOW)).toBe(true);
  });

  it('refuses a changed body, a wrong secret, and old or future timestamps', () => {
    expect(verifyMuxSignature(sign(NOW), Buffer.from(`${body.toString()} `), SECRET, NOW)).toBe(
      false,
    );
    expect(verifyMuxSignature(sign(NOW, body, 'other'), body, SECRET, NOW)).toBe(false);
    const late = NOW - MUX_SIGNATURE_TOLERANCE_SECONDS - 1;
    expect(verifyMuxSignature(sign(late), body, SECRET, NOW)).toBe(false);
    expect(verifyMuxSignature(sign(NOW + 3600), body, SECRET, NOW)).toBe(false);
  });

  it('refuses missing and malformed headers', () => {
    for (const header of [
      undefined,
      '',
      `t=${String(NOW)}`,
      'v1=abc',
      `t=abc,v1=${'0'.repeat(64)}`,
      `t=${String(NOW)},v1=${'z'.repeat(64)}`,
      `t=${String(NOW)},v0=${sign(NOW).split('v1=')[1] ?? ''}`,
      'x'.repeat(2000),
    ]) {
      expect(verifyMuxSignature(header, body, SECRET, NOW)).toBe(false);
    }
  });
});
