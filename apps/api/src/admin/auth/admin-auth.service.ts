import { randomUUID } from 'node:crypto';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { Tx, User } from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_SESSION_IDLE_MINUTES,
  ADMIN_SESSION_MAX_HOURS,
  AdminAuthErrorCode,
  type AdminLoginResult,
  type AdminMe,
  type AdminSession,
  AuthErrorCode,
  isStaffRole,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { PasswordService } from '../../auth/password.service.js';
import { AuditLogRepository } from '../../auth/repositories/audit-log.repository.js';
import { SessionsRepository } from '../../auth/repositories/sessions.repository.js';
import { SessionRevocations } from '../../auth/session-revocations.js';
import { TokenService } from '../../auth/token.service.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { ADMIN_AUTH_LIMITS } from '../admin.constants.js';
import { AdminChallenges } from './admin-challenges.js';
import { MfaCrypto } from './mfa-crypto.js';
import { StaffAuthRepository } from './staff-auth.repository.js';
import { generateTotpSecret, otpauthUri, base32Encode, verifyTotp } from './totp.js';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** An admin session with its refresh token (the controller sets the cookie). */
export interface IssuedAdminSession {
  readonly session: AdminSession;
  readonly refreshToken: string;
  readonly refreshTokenExpiresAt: Date;
}

/** The refresh token of an admin session lives until the idle limit or the absolute end. */
export function adminRefreshExpiry(startedAt: Date, now: Date): Date {
  return new Date(
    Math.min(
      startedAt.getTime() + ADMIN_SESSION_MAX_HOURS * HOUR_MS,
      now.getTime() + ADMIN_SESSION_IDLE_MINUTES * MINUTE_MS,
    ),
  );
}

type CodeOutcome =
  | { readonly kind: 'ok'; readonly issued: IssuedAdminSession; readonly ended: string[] }
  | {
      readonly kind: 'ok_setup';
      readonly issued: IssuedAdminSession;
      readonly ended: string[];
      readonly recoveryCodes: string[];
    }
  | { readonly kind: 'invalid' };

/**
 * Admin panel sign-in (Step 20, user decisions): email + password of a moderator or admin, then an
 * authenticator code (TOTP). The first sign-in sets 2FA up (QR code + 10 recovery codes shown
 * once). Sessions are separate from the apps' (device platform `admin`, access tokens with scope
 * `admin`) and short: signed out after ADMIN_SESSION_IDLE_MINUTES without a refresh, and
 * ADMIN_SESSION_MAX_HOURS after the sign-in whatever happens. Every attempt is audit-logged.
 *
 * Idle: the admin panel refreshes only while the staff member is active; the refresh token lives
 * ADMIN_SESSION_IDLE_MINUTES from the last refresh (and never past the absolute end).
 */
@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger('AdminAuth');

  constructor(
    private readonly staff: StaffAuthRepository,
    private readonly sessions: SessionsRepository,
    private readonly audit: AuditLogRepository,
    private readonly tokens: TokenService,
    private readonly revocations: SessionRevocations,
    private readonly passwords: PasswordService,
    private readonly challenges: AdminChallenges,
    private readonly crypto: MfaCrypto,
    private readonly limiter: RateLimiter,
  ) {}

  // ---- Password step ---------------------------------------------------------------------------

  async login(email: string, password: string, meta: RequestMeta): Promise<AdminLoginResult> {
    this.crypto.assertAvailable();
    await this.limiter.consume('admin.login.email', email, ADMIN_AUTH_LIMITS.loginPerEmail);
    const candidate = await this.staff.findUserByEmail(this.staff.primary, email);
    // Argon2id runs for unknown emails too (timing), and staff or not gets the same answer.
    const valid = await this.passwords.verify(candidate?.passwordHash ?? null, password);
    if (
      candidate === undefined ||
      !valid ||
      !isStaffRole(candidate.role) ||
      candidate.status !== 'active'
    ) {
      await this.audit.write(this.staff.primary, {
        actorType: candidate === undefined ? 'system' : 'user',
        actorUserId: candidate?.id ?? null,
        action: ADMIN_AUDIT_ACTIONS.SignInFailed,
        entityType: candidate === undefined ? null : 'user',
        entityId: candidate?.id ?? null,
        meta,
        metadata: {
          step: 'password',
          reason:
            candidate === undefined
              ? 'unknown_email'
              : !valid
                ? 'wrong_password'
                : !isStaffRole(candidate.role)
                  ? 'not_staff'
                  : 'account_not_active',
        },
      });
      throw new UnauthorizedException(AdminAuthErrorCode.InvalidCredentials);
    }

    const mfa = await this.staff.findMfa(this.staff.primary, candidate.id);
    if (mfa?.enabledAt !== null && mfa?.enabledAt !== undefined) {
      return { step: 'mfa', challengeToken: await this.challenges.create(candidate.id, 'mfa') };
    }

    // First sign-in (or an unfinished / reset setup): a new secret for the authenticator app.
    const secret = generateTotpSecret();
    await this.staff.primary.transaction(async (tx) => {
      await this.staff.startSetup(
        tx,
        candidate.id,
        this.crypto.encryptSecret(candidate.id, secret),
      );
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: candidate.id,
        action: ADMIN_AUDIT_ACTIONS.MfaSetupStarted,
        entityType: 'user',
        entityId: candidate.id,
        meta,
      });
    });
    return {
      step: 'mfa_setup',
      challengeToken: await this.challenges.create(candidate.id, 'mfa_setup'),
      otpauthUri: otpauthUri(secret, candidate.email ?? candidate.id),
      secret: base32Encode(secret),
    };
  }

  // ---- Code step -------------------------------------------------------------------------------

  /** First code from the authenticator app: 2FA on, recovery codes (shown once), signed in. */
  async confirmSetup(
    challengeToken: string,
    code: string,
    meta: RequestMeta,
  ): Promise<IssuedAdminSession & { recoveryCodes: string[] }> {
    this.crypto.assertAvailable();
    const userId = await this.challenges.attempt(challengeToken, 'mfa_setup');
    await this.limiter.consume('admin.mfa.user', userId, ADMIN_AUTH_LIMITS.mfaPerUser);
    const outcome = await this.staff.primary.transaction(async (tx): Promise<CodeOutcome> => {
      const user = await this.activeStaff(tx, userId);
      const mfa = await this.staff.lockMfa(tx, userId);
      if (user === undefined || mfa === undefined || mfa.enabledAt !== null) {
        throw new UnauthorizedException(AdminAuthErrorCode.ChallengeInvalid);
      }
      const now = new Date();
      const secret = this.crypto.decryptSecret(userId, mfa.secretCiphertext);
      const step = verifyTotp(secret, code, Math.floor(now.getTime() / 1000), null);
      if (step === null) {
        await this.codeFailed(tx, userId, 'setup', meta);
        return { kind: 'invalid' };
      }
      await this.staff.enable(tx, userId, step, now);
      const recovery = this.crypto.newRecoveryCodes(userId);
      await this.staff.replaceRecoveryCodes(tx, userId, recovery.hashes);
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: userId,
        action: ADMIN_AUDIT_ACTIONS.MfaEnabled,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: { recoveryCodes: recovery.codes.length },
      });
      const { issued, ended } = await this.issue(tx, user, now, meta, 'totp');
      return { kind: 'ok_setup', issued, ended, recoveryCodes: recovery.codes };
    });
    if (outcome.kind !== 'ok_setup') {
      throw new UnauthorizedException(AdminAuthErrorCode.CodeInvalid);
    }
    await this.finish(challengeToken, outcome.ended);
    return { ...outcome.issued, recoveryCodes: outcome.recoveryCodes };
  }

  /** An authenticator code (or a one-time recovery code): signed in. */
  async verify(
    challengeToken: string,
    input: { readonly code?: string | undefined; readonly recoveryCode?: string | undefined },
    meta: RequestMeta,
  ): Promise<IssuedAdminSession> {
    this.crypto.assertAvailable();
    const userId = await this.challenges.attempt(challengeToken, 'mfa');
    await this.limiter.consume('admin.mfa.user', userId, ADMIN_AUTH_LIMITS.mfaPerUser);
    const outcome = await this.staff.primary.transaction(async (tx): Promise<CodeOutcome> => {
      const user = await this.activeStaff(tx, userId);
      const mfa = await this.staff.lockMfa(tx, userId);
      if (user === undefined || mfa?.enabledAt === null || mfa === undefined) {
        throw new UnauthorizedException(AdminAuthErrorCode.ChallengeInvalid);
      }
      const now = new Date();
      let method: 'totp' | 'recovery_code';
      if (input.code !== undefined) {
        const secret = this.crypto.decryptSecret(userId, mfa.secretCiphertext);
        const step = verifyTotp(
          secret,
          input.code,
          Math.floor(now.getTime() / 1000),
          mfa.lastUsedStep,
        );
        if (step === null) {
          await this.codeFailed(tx, userId, 'totp', meta);
          return { kind: 'invalid' };
        }
        await this.staff.markStepUsed(tx, userId, step);
        method = 'totp';
      } else if (input.recoveryCode !== undefined) {
        const left = await this.staff.useRecoveryCode(
          tx,
          userId,
          this.crypto.hashRecoveryCode(userId, input.recoveryCode),
        );
        if (left === null) {
          await this.codeFailed(tx, userId, 'recovery_code', meta);
          return { kind: 'invalid' };
        }
        await this.audit.write(tx, {
          actorType: 'admin',
          actorUserId: userId,
          action: ADMIN_AUDIT_ACTIONS.RecoveryCodeUsed,
          entityType: 'user',
          entityId: userId,
          meta,
          metadata: { recoveryCodesLeft: left },
        });
        method = 'recovery_code';
      } else {
        throw new UnauthorizedException(AdminAuthErrorCode.CodeInvalid);
      }
      const { issued, ended } = await this.issue(tx, user, now, meta, method);
      return { kind: 'ok', issued, ended };
    });
    if (outcome.kind !== 'ok') throw new UnauthorizedException(AdminAuthErrorCode.CodeInvalid);
    await this.finish(challengeToken, outcome.ended);
    return outcome.issued;
  }

  // ---- Sessions --------------------------------------------------------------------------------

  /**
   * Rotates the admin refresh token (cookie). Refused once idle (the token expired) or past the
   * absolute end, for non-staff or inactive accounts, without 2FA, and for app tokens. Reusing a
   * used token ends the session (stolen token).
   */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedAdminSession> {
    const tokenHash = this.tokens.hashRefreshToken(refreshToken);
    const now = new Date();
    const outcome = await this.staff.primary.transaction(async (tx) => {
      const record = await this.sessions.lockByHash(tx, tokenHash);
      if (record === undefined || record.revokedAt !== null || record.devicePlatform !== 'admin') {
        return { kind: 'invalid' as const, revoked: [] as string[] };
      }
      if (record.usedAt !== null) {
        const revoked = await this.sessions.revokeTokens(
          tx,
          { familyId: record.familyId },
          'reuse_detected',
        );
        await this.audit.write(tx, {
          actorType: 'admin',
          actorUserId: record.userId,
          action: 'auth.refresh_reuse_detected',
          entityType: 'user',
          entityId: record.userId,
          meta,
          metadata: { deviceId: record.deviceId, platform: 'admin' },
        });
        return { kind: 'reused' as const, revoked: [record.familyId, ...revoked] };
      }
      const startedAt = await this.sessions.familyStartedAt(tx, record.familyId);
      const mfa = await this.staff.findMfa(tx, record.userId);
      if (
        record.expiresAt <= now ||
        startedAt.getTime() + ADMIN_SESSION_MAX_HOURS * HOUR_MS <= now.getTime() ||
        record.deviceRevokedAt !== null ||
        record.userStatus !== 'active' ||
        !isStaffRole(record.userRole) ||
        mfa?.enabledAt === null ||
        mfa === undefined
      ) {
        const revoked = await this.sessions.revokeTokens(
          tx,
          { familyId: record.familyId },
          'sign_out',
        );
        return { kind: 'invalid' as const, revoked: [record.familyId, ...revoked] };
      }
      const next = this.tokens.createRefreshToken();
      const expiresAt = adminRefreshExpiry(startedAt, now);
      const nextId = await this.sessions.insertRefreshToken(tx, {
        userId: record.userId,
        deviceId: record.deviceId,
        familyId: record.familyId,
        tokenHash: next.hash,
        expiresAt,
      });
      await this.sessions.markUsed(tx, record.id, nextId);
      await this.sessions.touchDevice(tx, record.deviceId);
      return {
        kind: 'ok' as const,
        record,
        role: record.userRole,
        refreshToken: next.token,
        expiresAt,
        authTime: Math.floor(startedAt.getTime() / 1000),
      };
    });

    if (outcome.kind !== 'ok') {
      await this.revocations.revoke(outcome.revoked);
      throw new UnauthorizedException(
        outcome.kind === 'reused' ? AuthErrorCode.RefreshReused : AuthErrorCode.RefreshInvalid,
      );
    }
    const access = await this.tokens.signAccessToken(
      {
        userId: outcome.record.userId,
        role: outcome.role,
        sessionId: outcome.record.familyId,
        deviceId: outcome.record.deviceId,
        authTime: outcome.authTime,
        scope: 'admin',
      },
      now,
    );
    return {
      session: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
      },
      refreshToken: outcome.refreshToken,
      refreshTokenExpiresAt: outcome.expiresAt,
    };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const revoked = await this.staff.primary.transaction(async (tx) => {
      const families = await this.sessions.revokeTokens(
        tx,
        { familyId: auth.sessionId },
        'sign_out',
      );
      await this.sessions.revokeDevices(tx, { deviceId: auth.deviceId });
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: auth.userId,
        action: ADMIN_AUDIT_ACTIONS.SignOut,
        entityType: 'user',
        entityId: auth.userId,
        meta,
      });
      return families;
    });
    await this.revocations.revoke([auth.sessionId, ...revoked]);
  }

  async me(auth: AuthContext): Promise<AdminMe> {
    const member = await this.staff.staffMember(this.staff.primary, auth.userId);
    if (member === undefined || member.status !== 'active' || !isStaffRole(member.role)) {
      throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
    }
    return {
      id: member.id,
      email: member.email,
      displayName: member.displayName,
      role: member.role,
      mfaEnabled: member.mfaEnabled,
    };
  }

  /**
   * Ends every admin panel session of a user (demotion, 2FA reset). Runs in the caller's
   * transaction; returns the families to mark revoked after the commit.
   */
  async endAdminSessions(tx: Tx, userId: string): Promise<string[]> {
    const deviceId = await this.staff.adminDeviceId(tx, userId);
    if (deviceId === undefined) return [];
    const families = await this.sessions.revokeTokens(tx, { deviceId }, 'admin_revoked');
    await this.sessions.revokeDevices(tx, { deviceId });
    return families;
  }

  // ---- Internals -------------------------------------------------------------------------------

  /** The user, locked, while still an active moderator or admin. */
  private async activeStaff(tx: Tx, userId: string): Promise<User | undefined> {
    const user = await this.staff.lockUser(tx, userId);
    return user !== undefined && user.status === 'active' && isStaffRole(user.role)
      ? user
      : undefined;
  }

  private async codeFailed(
    tx: Tx,
    userId: string,
    kind: 'setup' | 'totp' | 'recovery_code',
    meta: RequestMeta,
  ): Promise<void> {
    await this.audit.write(tx, {
      actorType: 'admin',
      actorUserId: userId,
      action: ADMIN_AUDIT_ACTIONS.MfaFailed,
      entityType: 'user',
      entityId: userId,
      meta,
      metadata: { kind },
    });
  }

  /**
   * Starts an admin panel session: the user's admin device (its previous session ends), a new
   * refresh token family, the sign-in audit entry, and an access token with scope `admin`.
   */
  private async issue(
    tx: Tx,
    user: User,
    now: Date,
    meta: RequestMeta,
    method: 'totp' | 'recovery_code',
  ): Promise<{ issued: IssuedAdminSession; ended: string[] }> {
    if (!isStaffRole(user.role))
      throw new UnauthorizedException(AdminAuthErrorCode.InvalidCredentials);
    const deviceId = await this.staff.upsertAdminDevice(tx, user.id, meta.userAgent);
    const ended = await this.sessions.revokeTokens(tx, { deviceId }, 'sign_out');
    const familyId = randomUUID();
    const refresh = this.tokens.createRefreshToken();
    const refreshTokenExpiresAt = adminRefreshExpiry(now, now);
    await this.sessions.insertRefreshToken(tx, {
      userId: user.id,
      deviceId,
      familyId,
      tokenHash: refresh.hash,
      expiresAt: refreshTokenExpiresAt,
    });
    await this.audit.write(tx, {
      actorType: 'admin',
      actorUserId: user.id,
      action: ADMIN_AUDIT_ACTIONS.SignIn,
      entityType: 'user',
      entityId: user.id,
      meta,
      metadata: { method, role: user.role, deviceId },
    });
    const access = await this.tokens.signAccessToken(
      {
        userId: user.id,
        role: user.role,
        sessionId: familyId,
        deviceId,
        authTime: Math.floor(now.getTime() / 1000),
        scope: 'admin',
      },
      now,
    );
    return {
      issued: {
        session: {
          accessToken: access.token,
          accessTokenExpiresAt: access.expiresAt.toISOString(),
        },
        refreshToken: refresh.token,
        refreshTokenExpiresAt,
      },
      ended,
    };
  }

  private async finish(challengeToken: string, ended: readonly string[]): Promise<void> {
    await this.challenges.consume(challengeToken);
    try {
      await this.revocations.revoke(ended);
    } catch (error) {
      this.logger.warn(
        `Could not mark the replaced admin session revoked: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
