import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';

export const TEST_JWT_SECRET = 'local_only_realtime_test_secret_0123456789abcdef';

export interface TestTokenOptions {
  readonly userId: string;
  readonly sessionId?: string;
  readonly secret?: string;
  /** Seconds from now until the token expires (negative: already expired). */
  readonly expiresInSeconds?: number;
  readonly typ?: string;
  readonly issuer?: string;
  readonly role?: string;
}

/** An access token exactly as the API signs it (apps/api/src/auth/token.service.ts). */
export async function signTestToken(options: TestTokenOptions): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    role: options.role ?? 'user',
    sid: options.sessionId ?? randomUUID(),
    did: randomUUID(),
    auth_time: now,
  })
    .setProtectedHeader({ alg: 'HS256', typ: options.typ ?? 'at+jwt' })
    .setSubject(options.userId)
    .setIssuer(options.issuer ?? 'bholtav-api')
    .setAudience('bholtav')
    .setIssuedAt(now - 1)
    .setExpirationTime(now + (options.expiresInSeconds ?? 900))
    .setJti(randomUUID())
    .sign(new TextEncoder().encode(options.secret ?? TEST_JWT_SECRET));
}
