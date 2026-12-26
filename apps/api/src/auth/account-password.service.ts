import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { type Database } from '@bholtav/db';
import {
  AuthErrorCode,
  PASSWORD_RESET_LINK_MINUTES,
  type PasswordResetRequested,
} from '@bholtav/validation';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { EMAIL_PROVIDER, type EmailMessage, type EmailProvider } from '../email/email-provider.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { REDIS } from '../redis/redis.module.js';
import { AUTH_LIMITS } from './auth.constants.js';
import type { AuthContext, RequestMeta } from './auth.types.js';
import { passwordChangedEmail, passwordResetEmail } from './password-emails.js';
import { PasswordService } from './password.service.js';
import { AuditLogRepository } from './repositories/audit-log.repository.js';
import { SessionsRepository } from './repositories/sessions.repository.js';
import { UsersRepository } from './repositories/users.repository.js';
import { SessionRevocations } from './session-revocations.js';

const RESET_TTL_SECONDS = PASSWORD_RESET_LINK_MINUTES * 60;

/** A reset link, stored under the SHA-256 of its token (the token itself is never stored). */
const resetRecordSchema = z.object({
  userId: z.uuid(),
  /** Fingerprint of the password hash when the link was sent: a later change voids the link. */
  stamp: z.string(),
});

const tokenKey = (tokenHash: string) => `pwreset:token:${tokenHash}`;
/** The user's newest link: asking again replaces (and so voids) the previous one. */
const userKey = (userId: string) => `pwreset:user:${userId}`;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function parseResetRecord(stored: string | null): z.output<typeof resetRecordSchema> | null {
  if (stored === null) return null;
  try {
    const parsed = resetRecordSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function passwordStamp(passwordHash: string | null): string {
  return sha256(passwordHash ?? '').slice(0, 32);
}

/**
 * "Forgot password?" (an emailed link) and "Change password" (signed in) (brief 8.28).
 *
 * A reset link carries 32 random bytes; Redis keeps only their SHA-256 for 30 minutes. A link
 * works once, only while it is the user's newest, and only while the password is still the one it
 * was sent for. Resetting signs the account out everywhere; changing keeps only the current
 * session. Both send a "your password was changed" email.
 */
@Injectable()
export class AccountPasswordService {
  private readonly logger = new Logger('AccountPassword');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository,
    private readonly audit: AuditLogRepository,
    private readonly passwords: PasswordService,
    private readonly revocations: SessionRevocations,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Emails a reset link when an active account uses the address. Answers the same either way, and
   * sends the email after answering, so neither the answer nor its timing tells who has an account.
   */
  async requestReset(email: string, meta: RequestMeta): Promise<PasswordResetRequested> {
    if (this.env.EMAIL_PROVIDER === 'none') {
      throw new ServiceUnavailableException(AuthErrorCode.EmailUnavailable);
    }
    await this.limiter.consume('password.forgot.email', email, AUTH_LIMITS.passwordForgotPerEmail);
    const answer = { expiresInMinutes: PASSWORD_RESET_LINK_MINUTES };
    const target = await this.users.findPasswordResetTarget(email);
    if (target?.status !== 'active') return answer;

    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    const record = JSON.stringify({ userId: target.id, stamp: passwordStamp(target.passwordHash) });
    const previous = await this.redis.get(userKey(target.id));
    const writes = this.redis
      .multi()
      .set(tokenKey(tokenHash), record, 'EX', RESET_TTL_SECONDS)
      .set(userKey(target.id), tokenHash, 'EX', RESET_TTL_SECONDS);
    if (previous !== null) writes.del(tokenKey(previous));
    await writes.exec();

    const link = `${this.env.SITE_URL}/reset-password#token=${token}`;
    this.inBackground('password reset', async () => {
      await this.audit.record(this.database.primary, {
        action: 'auth.password_reset_requested',
        userId: target.id,
        meta,
      });
      const contact = await this.users.emailContact(target.id);
      if (contact?.email === undefined || contact.email === null) return null;
      return passwordResetEmail(contact.language, contact.email, link);
    });
    return answer;
  }

  /** Sets the new password chosen through a reset link and signs the account out everywhere. */
  async resetPassword(token: string, password: string, meta: RequestMeta): Promise<void> {
    const tokenHash = sha256(token);
    // GETDEL: a link works once, even when it is opened twice at the same moment.
    const record = parseResetRecord(await this.redis.getdel(tokenKey(tokenHash)));
    if (record === null) throw new BadRequestException(AuthErrorCode.ResetLinkInvalid);
    const { userId, stamp } = record;
    if ((await this.redis.get(userKey(userId))) !== tokenHash) {
      throw new BadRequestException(AuthErrorCode.ResetLinkInvalid);
    }

    const passwordHash = await this.passwords.hash(password);
    const changedAt = new Date();
    const revoked = await this.database.primary.transaction(async (tx) => {
      const user = await this.users.lockById(tx, userId);
      if (user?.status !== 'active' || passwordStamp(user.passwordHash) !== stamp) return null;
      await this.users.update(tx, userId, {
        passwordHash,
        // Opening the emailed link proves the mailbox belongs to the account's owner.
        emailVerifiedAt: user.emailVerifiedAt ?? changedAt,
      });
      const families = await this.sessions.revokeTokens(tx, { userId }, 'password_changed');
      await this.sessions.revokeDevices(tx, { userId });
      await this.audit.record(tx, { action: 'auth.password_reset', userId, meta });
      return families;
    });
    if (revoked === null) throw new BadRequestException(AuthErrorCode.ResetLinkInvalid);

    await this.redis.del(userKey(userId));
    await this.revocations.revoke(revoked);
    this.sendChangedEmail(userId, changedAt);
  }

  /** Changes the password of the signed-in user; every other session is signed out. */
  async changePassword(
    auth: AuthContext,
    input: { currentPassword: string; newPassword: string },
    meta: RequestMeta,
  ): Promise<void> {
    await this.limiter.consume(
      'password.change.user',
      auth.userId,
      AUTH_LIMITS.passwordChangePerUser,
    );
    // Verify outside the transaction: Argon2id is slow on purpose, and must not hold a row lock.
    const candidate = await this.database.primary.transaction((tx) =>
      this.users.lockById(tx, auth.userId),
    );
    if (candidate?.status !== 'active') {
      throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
    }
    if (candidate.passwordHash === null) {
      throw new ConflictException(AuthErrorCode.PasswordNotSet);
    }
    if (!(await this.passwords.verify(candidate.passwordHash, input.currentPassword))) {
      throw new BadRequestException(AuthErrorCode.WrongPassword);
    }

    const passwordHash = await this.passwords.hash(input.newPassword);
    const changedAt = new Date();
    const revoked = await this.database.primary.transaction(async (tx) => {
      const user = await this.users.lockById(tx, auth.userId);
      // The password changed while we were verifying (e.g. a reset): try again with the new one.
      if (user?.passwordHash !== candidate.passwordHash) {
        throw new BadRequestException(AuthErrorCode.WrongPassword);
      }
      await this.users.update(tx, auth.userId, { passwordHash });
      const families = await this.sessions.revokeOtherTokens(
        tx,
        auth.userId,
        auth.sessionId,
        'password_changed',
      );
      await this.sessions.revokeOtherDevices(tx, auth.userId, auth.deviceId);
      await this.audit.record(tx, {
        action: 'auth.password_changed',
        userId: auth.userId,
        meta,
        metadata: { deviceId: auth.deviceId },
      });
      return families;
    });

    // Reset links sent for the old password stop working.
    await this.redis.del(userKey(auth.userId));
    await this.revocations.revoke(revoked);
    this.sendChangedEmail(auth.userId, changedAt);
  }

  private sendChangedEmail(userId: string, changedAt: Date): void {
    this.inBackground('password changed', async () => {
      const contact = await this.users.emailContact(userId);
      if (contact?.email === undefined || contact.email === null) return null;
      return passwordChangedEmail(
        contact.language,
        contact.email,
        changedAt,
        `${this.env.SITE_URL}/forgot-password`,
      );
    });
  }

  /**
   * Builds and sends an email after the request has been answered. A failure is logged only: the
   * user can ask again, and a password change never fails because its notice could not be sent.
   */
  private inBackground(what: string, build: () => Promise<EmailMessage | null>): void {
    void (async () => {
      try {
        const message = await build();
        if (message !== null) await this.email.send(message);
      } catch (error) {
        this.logger.error(
          `Could not send the ${what} email: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    })();
  }
}
