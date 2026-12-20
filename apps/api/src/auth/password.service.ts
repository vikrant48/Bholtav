import { Injectable } from '@nestjs/common';
import { type Algorithm, hash, verify } from '@node-rs/argon2';

// `Algorithm` is a const enum, which isolated modules cannot read: Argon2id is its value 2.
// eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- const enum value, see above
const ARGON2ID = 2 as Algorithm.Argon2id;

/**
 * Argon2id with the OWASP Password Storage Cheat Sheet parameters (19 MiB, 2 iterations,
 * 1 lane). Hashes are PHC strings (`$argon2id$v=19$m=19456,t=2,p=1$…`), so the parameters can be
 * raised later: `needsRehash` tells when a stored hash should be upgraded at the next sign-in.
 */
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const CURRENT_PARAMS = `m=${String(OPTIONS.memoryCost)},t=${String(OPTIONS.timeCost)},p=${String(OPTIONS.parallelism)}`;

@Injectable()
export class PasswordService {
  /** Verified when no account matches, so "unknown email" takes as long as "wrong password". */
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return hash(password, OPTIONS);
  }

  async verify(storedHash: string | null, password: string): Promise<boolean> {
    if (storedHash === null) {
      this.dummyHash ??= this.hash('timing-equaliser-not-a-password');
      await verify(await this.dummyHash, password).catch(() => false);
      return false;
    }
    try {
      return await verify(storedHash, password);
    } catch {
      return false;
    }
  }

  needsRehash(storedHash: string): boolean {
    return !storedHash.startsWith('$argon2id$v=19$') || !storedHash.includes(`$${CURRENT_PARAMS}$`);
  }
}
