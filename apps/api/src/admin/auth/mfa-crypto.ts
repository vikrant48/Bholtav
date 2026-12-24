import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { RECOVERY_CODE_COUNT } from '@bholtav/validation';
import { ENV, type Env } from '../../config/env.js';

const VERSION = 'v1';
const RECOVERY_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** Thrown when a stored ciphertext cannot be decrypted (wrong key, tampered, other user). */
export class MfaSecretUnreadableError extends Error {}

/** `abcde-23456`: 50 random bits (10 base32 characters), as RECOVERY_CODE_PATTERN. */
export function generateRecoveryCode(): string {
  let code = '';
  for (let index = 0; index < 10; index += 1) {
    if (index === 5) code += '-';
    code += RECOVERY_ALPHABET.charAt(randomInt(RECOVERY_ALPHABET.length));
  }
  return code;
}

/**
 * The admin panel's 2FA secrets at rest (Step 20, user decision):
 *
 * - TOTP secrets are encrypted with AES-256-GCM under ADMIN_MFA_ENCRYPTION_KEY (a fresh 96-bit IV
 *   each time; the user ID is the additional authenticated data, so a ciphertext copied to another
 *   account does not decrypt). Stored as `v1.<iv>.<tag>.<ciphertext>` (base64url).
 * - Recovery codes are stored as HMAC-SHA-256 (hex) keyed with a sub-key derived from the same
 *   key (HKDF, `bholtav-admin-recovery-codes`), over `userId:code`. The codes carry 50 random bits
 *   and the key is secret, so a slow hash (Argon2id) adds nothing; HMAC keeps the check cheap and
 *   constant-time. Rotating the key ends every staff member's 2FA (set up again at sign-in).
 *
 * Without the key (allowed outside production only) admin sign-in answers 503.
 */
@Injectable()
export class MfaCrypto {
  private readonly key: Buffer | undefined;
  private readonly recoveryKey: Buffer | undefined;

  constructor(@Inject(ENV) env: Env) {
    if (env.ADMIN_MFA_ENCRYPTION_KEY !== undefined) {
      this.key = Buffer.from(env.ADMIN_MFA_ENCRYPTION_KEY, 'base64');
      this.recoveryKey = Buffer.from(
        hkdfSync('sha256', this.key, Buffer.alloc(0), 'bholtav-admin-recovery-codes', 32),
      );
    }
  }

  /** 503 unless the key is configured (checked before any admin sign-in work). */
  assertAvailable(): void {
    if (this.key === undefined) throw new ServiceUnavailableException();
  }

  encryptSecret(userId: string, secret: Uint8Array): string {
    const key = this.requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(userId));
    const data = Buffer.concat([cipher.update(secret), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, data]
      .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
      .join('.');
  }

  decryptSecret(userId: string, stored: string): Buffer {
    const key = this.requireKey();
    const [version, iv, tag, data] = stored.split('.');
    if (version !== VERSION || iv === undefined || tag === undefined || data === undefined) {
      throw new MfaSecretUnreadableError();
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
      decipher.setAAD(Buffer.from(userId));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]);
    } catch {
      throw new MfaSecretUnreadableError();
    }
  }

  /** RECOVERY_CODE_COUNT new codes and their hashes. */
  newRecoveryCodes(userId: string): { codes: string[]; hashes: string[] } {
    const codes = new Set<string>();
    while (codes.size < RECOVERY_CODE_COUNT) codes.add(generateRecoveryCode());
    const list = [...codes];
    return { codes: list, hashes: list.map((code) => this.hashRecoveryCode(userId, code)) };
  }

  hashRecoveryCode(userId: string, code: string): string {
    const key = this.recoveryKey;
    if (key === undefined) throw new ServiceUnavailableException();
    return createHmac('sha256', key).update(`${userId}:${code}`).digest('hex');
  }

  /** Constant-time comparison of two hex hashes. */
  static sameHash(a: string, b: string): boolean {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && timingSafeEqual(left, right);
  }

  private requireKey(): Buffer {
    if (this.key === undefined) throw new ServiceUnavailableException();
    return this.key;
  }
}
