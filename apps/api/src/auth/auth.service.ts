import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { type Database, type Tx, type User } from '@bholtav/db';
import {
  type ApiErrorResponse,
  AuthErrorCode,
  OrderErrorCode,
  type AuthSession,
  type AuthUser,
  type DeviceInfo,
  type OtpChallenge,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { FavoritesService } from '../favorites/favorites.service.js';
import { ListingsService } from '../listings/listings.service.js';
import { MediaRepository } from '../media/media.repository.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { hasOpenOrders } from '../orders/order-records.js';
import { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import { RecentlyViewedService } from '../recently-viewed/recently-viewed.service.js';
import { SavedSearchesService } from '../saved-searches/saved-searches.service.js';
import { PublicProfileCache } from '../users/public-profile.cache.js';
import { AUTH_LIMITS, RECENT_AUTH_SECONDS } from './auth.constants.js';
import type { AuthContext, RequestMeta } from './auth.types.js';
import { IdentityVerifier, type VerifiedIdentity } from './identity/identity-verifier.js';
import { OtpService } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { AuditLogRepository } from './repositories/audit-log.repository.js';
import { SessionsRepository } from './repositories/sessions.repository.js';
import { type AccountRow, UsersRepository } from './repositories/users.repository.js';
import { SessionRevocations } from './session-revocations.js';
import { TokenService } from './token.service.js';

export type SignInMethod = 'otp' | 'password' | 'google' | 'apple';

/**
 * 403 `auth.account_suspended`, with `until` (ISO) when the suspension has an end (Step 20), so
 * the apps can say until when. Clients translate the code.
 */
export class AccountSuspendedException extends HttpException {
  constructor(until: Date | null) {
    const body: ApiErrorResponse = {
      statusCode: HttpStatus.FORBIDDEN,
      error: 'Forbidden',
      message: AuthErrorCode.AccountSuspended,
      ...(until === null ? {} : { until: until.toISOString() }),
    };
    super(body, HttpStatus.FORBIDDEN);
  }
}

/** Sign-in and refresh of a suspended or banned account (Steps 19/20); null for other statuses. */
export function blockedAccountError(
  status: User['status'],
  suspendedUntil: Date | null,
): HttpException | null {
  if (status === 'suspended') return new AccountSuspendedException(suspendedUntil);
  if (status === 'banned') return new ForbiddenException(AuthErrorCode.AccountBanned);
  return null;
}

/** A session with its refresh token; the controller decides body (mobile) or cookie (web). */
export interface IssuedSession {
  readonly session: AuthSession & { refreshToken: string };
  readonly refreshTokenExpiresAt: Date;
  readonly platform: DeviceInfo['platform'];
}

interface ResolvedUser {
  readonly user: User;
  readonly isNewUser: boolean;
  /** Sessions ended while resolving (e.g. an unverified account taken over by its email owner). */
  readonly revokedSessions?: readonly string[];
}

export function toAuthUser(row: AccountRow): AuthUser {
  return {
    id: row.id,
    role: row.role,
    phone: row.phone,
    email: row.email,
    emailVerified: row.emailVerifiedAt !== null,
    hasPassword: row.hasPassword,
    profileComplete: row.profileComplete,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Sign-in, token rotation, sign-out and account deletion (brief §5: 15-minute access tokens,
 * rotating refresh tokens hashed in the database, per device, with reuse detection).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly users: UsersRepository,
    private readonly sessions: SessionsRepository,
    private readonly audit: AuditLogRepository,
    private readonly tokens: TokenService,
    private readonly revocations: SessionRevocations,
    private readonly otp: OtpService,
    private readonly passwords: PasswordService,
    private readonly identities: IdentityVerifier,
    private readonly limiter: RateLimiter,
    private readonly media: MediaRepository,
    private readonly listings: ListingsService,
    private readonly favorites: FavoritesService,
    private readonly savedSearches: SavedSearchesService,
    private readonly recentlyViewed: RecentlyViewedService,
    private readonly notifications: NotificationsService,
    private readonly publicProfiles: PublicProfileCache,
  ) {}

  // ---- Phone OTP -------------------------------------------------------------------------------

  requestOtp(phone: string): Promise<OtpChallenge> {
    return this.otp.request(phone);
  }

  async verifyOtp(
    input: { phone: string; code: string; device: DeviceInfo },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    await this.otp.verify(input.phone, input.code);
    return this.signIn('otp', input.device, meta, async (tx) => {
      const existing = await this.users.findBy(tx, 'phone', input.phone);
      if (existing !== undefined) {
        if (existing.phoneVerifiedAt === null) {
          await this.users.update(tx, existing.id, { phoneVerifiedAt: new Date() });
        }
        return { user: existing, isNewUser: false };
      }
      const created = await this.users.insert(tx, {
        phone: input.phone,
        phoneVerifiedAt: new Date(),
      });
      if (created !== undefined) return { user: created, isNewUser: true };
      // Created by a concurrent request in the meantime.
      const raced = await this.users.findBy(tx, 'phone', input.phone);
      if (raced === undefined) throw new Error('User vanished during sign-in');
      return { user: raced, isNewUser: false };
    });
  }

  // ---- Email + password ------------------------------------------------------------------------

  async registerWithEmail(
    input: { email: string; password: string; device: DeviceInfo },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const passwordHash = await this.passwords.hash(input.password);
    return this.signIn('password', input.device, meta, async (tx) => {
      const created = await this.users.insert(tx, { email: input.email, passwordHash });
      if (created === undefined) throw new ConflictException(AuthErrorCode.EmailTaken);
      return { user: created, isNewUser: true };
    });
  }

  async signInWithEmail(
    input: { email: string; password: string; device: DeviceInfo },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    await this.limiter.consume('login.email', input.email, AUTH_LIMITS.loginPerEmail);
    // Verify outside the transaction: Argon2id is slow on purpose, and must not hold a row lock.
    const candidate = await this.database.primary.transaction((tx) =>
      this.users.findBy(tx, 'email', input.email),
    );
    const valid = await this.passwords.verify(candidate?.passwordHash ?? null, input.password);
    if (candidate === undefined || candidate.passwordHash === null || !valid) {
      throw new UnauthorizedException(AuthErrorCode.InvalidCredentials);
    }
    const upgradedHash = this.passwords.needsRehash(candidate.passwordHash)
      ? await this.passwords.hash(input.password)
      : undefined;
    return this.signIn('password', input.device, meta, async (tx) => {
      const user = await this.users.lockById(tx, candidate.id);
      // The password (or the whole account) changed while we were verifying.
      if (user?.passwordHash !== candidate.passwordHash) {
        throw new UnauthorizedException(AuthErrorCode.InvalidCredentials);
      }
      if (upgradedHash !== undefined) {
        await this.users.update(tx, user.id, { passwordHash: upgradedHash });
      }
      return { user, isNewUser: false };
    });
  }

  // ---- Google / Apple --------------------------------------------------------------------------

  async signInWithGoogle(
    input: { idToken: string; device: DeviceInfo },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const identity = await this.identities.verifyGoogle(input.idToken);
    return this.signIn('google', input.device, meta, (tx) =>
      this.linkOrCreate(tx, 'googleSubject', identity),
    );
  }

  async signInWithApple(
    input: { identityToken: string; nonce: string; device: DeviceInfo },
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const identity = await this.identities.verifyApple(input.identityToken, input.nonce);
    return this.signIn('apple', input.device, meta, (tx) =>
      this.linkOrCreate(tx, 'appleSubject', identity),
    );
  }

  /**
   * Finds the account of a Google/Apple identity. A verified email that matches an existing
   * account links to it. If that account's email was never verified (registered with a password
   * by whoever typed the address), the provider proves the real owner: the unverified password is
   * removed and its sessions are ended (prevents account pre-hijacking).
   */
  private async linkOrCreate(
    tx: Tx,
    column: 'googleSubject' | 'appleSubject',
    identity: VerifiedIdentity,
  ): Promise<ResolvedUser> {
    const linked = await this.users.findBy(tx, column, identity.subject);
    if (linked !== undefined) return { user: linked, isNewUser: false };

    if (identity.verifiedEmail !== null) {
      const byEmail = await this.users.findBy(tx, 'email', identity.verifiedEmail);
      if (byEmail !== undefined) {
        this.assertActive(byEmail);
        const takeover = byEmail.emailVerifiedAt === null;
        let revokedSessions: string[] = [];
        if (takeover) {
          revokedSessions = await this.sessions.revokeTokens(
            tx,
            { userId: byEmail.id },
            'password_changed',
          );
          await this.sessions.revokeDevices(tx, { userId: byEmail.id });
        }
        await this.users.update(tx, byEmail.id, {
          [column]: identity.subject,
          emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date(),
          ...(takeover ? { passwordHash: null } : {}),
        });
        const user = await this.users.lockById(tx, byEmail.id);
        if (user === undefined) throw new Error('User vanished during sign-in');
        return { user, isNewUser: false, revokedSessions };
      }
    }

    const created = await this.users.insert(tx, {
      [column]: identity.subject,
      email: identity.verifiedEmail,
      emailVerifiedAt: identity.verifiedEmail === null ? null : new Date(),
    });
    if (created !== undefined) return { user: created, isNewUser: true };
    const raced = await this.users.findBy(tx, column, identity.subject);
    if (raced === undefined) throw new Error('User vanished during sign-in');
    return { user: raced, isNewUser: false };
  }

  // ---- Sessions --------------------------------------------------------------------------------

  /** Rotates a refresh token. Reusing a used token revokes its whole family (stolen token). */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedSession> {
    const tokenHash = this.tokens.hashRefreshToken(refreshToken);
    const now = new Date();
    const outcome = await this.database.primary.transaction(async (tx) => {
      const record = await this.sessions.lockByHash(tx, tokenHash);
      if (record === undefined) return { kind: 'invalid' as const };
      // Suspended or banned (Step 20): say so, whatever the token's state (the sanction already
      // revoked it), so the app can show why and until when.
      const blocked =
        record.devicePlatform === 'admin'
          ? null
          : blockedAccountError(record.userStatus, record.userSuspendedUntil);
      if (blocked !== null) {
        const revoked = await this.sessions.revokeTokens(
          tx,
          { familyId: record.familyId },
          'account_suspended',
        );
        return { kind: 'blocked' as const, error: blocked, revoked };
      }
      if (record.revokedAt !== null) return { kind: 'invalid' as const };

      if (record.usedAt !== null) {
        const revoked = await this.sessions.revokeTokens(
          tx,
          { familyId: record.familyId },
          'reuse_detected',
        );
        await this.audit.record(tx, {
          action: 'auth.refresh_reuse_detected',
          userId: record.userId,
          meta,
          metadata: { deviceId: record.deviceId },
        });
        return { kind: 'reused' as const, revoked: [record.familyId, ...revoked] };
      }

      // Admin panel sessions (Step 20) are refreshed only by the admin auth endpoints.
      const platform = record.devicePlatform;
      if (
        record.expiresAt <= now ||
        record.deviceRevokedAt !== null ||
        record.userStatus !== 'active' ||
        platform === 'admin'
      ) {
        const revoked = await this.sessions.revokeTokens(
          tx,
          { familyId: record.familyId },
          record.userStatus === 'active' ? 'sign_out' : 'account_suspended',
        );
        return { kind: 'invalid' as const, revoked };
      }

      const next = this.tokens.createRefreshToken();
      const refreshTokenExpiresAt = this.refreshExpiry(now);
      const nextId = await this.sessions.insertRefreshToken(tx, {
        userId: record.userId,
        deviceId: record.deviceId,
        familyId: record.familyId,
        tokenHash: next.hash,
        expiresAt: refreshTokenExpiresAt,
      });
      await this.sessions.markUsed(tx, record.id, nextId);
      await this.sessions.touchDevice(tx, record.deviceId);
      const startedAt = await this.sessions.familyStartedAt(tx, record.familyId);
      const account = await this.users.account(record.userId, tx);
      if (account === undefined) throw new Error('Token owner vanished');
      return {
        kind: 'ok' as const,
        account,
        record,
        platform,
        refreshToken: next.token,
        refreshTokenExpiresAt,
        authTime: Math.floor(startedAt.getTime() / 1000),
      };
    });

    if (outcome.kind === 'reused') {
      await this.revocations.revoke(outcome.revoked);
      this.logger.warn(`Refresh token reuse detected; session revoked`);
      throw new UnauthorizedException(AuthErrorCode.RefreshReused);
    }
    if (outcome.kind === 'blocked') {
      await this.revocations.revoke(outcome.revoked);
      throw outcome.error;
    }
    if (outcome.kind === 'invalid') {
      if (outcome.revoked !== undefined) await this.revocations.revoke(outcome.revoked);
      throw new UnauthorizedException(AuthErrorCode.RefreshInvalid);
    }

    const access = await this.tokens.signAccessToken(
      {
        userId: outcome.record.userId,
        role: outcome.account.role,
        sessionId: outcome.record.familyId,
        deviceId: outcome.record.deviceId,
        authTime: outcome.authTime,
      },
      now,
    );
    return {
      session: {
        user: toAuthUser(outcome.account),
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        refreshToken: outcome.refreshToken,
        refreshTokenExpiresAt: outcome.refreshTokenExpiresAt.toISOString(),
        isNewUser: false,
      },
      refreshTokenExpiresAt: outcome.refreshTokenExpiresAt,
      platform: outcome.platform,
    };
  }

  /** Signs out the current device. */
  async signOut(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const revoked = await this.database.primary.transaction(async (tx) => {
      const families = await this.sessions.revokeTokens(
        tx,
        { familyId: auth.sessionId },
        'sign_out',
      );
      await this.sessions.revokeDevices(tx, { deviceId: auth.deviceId });
      await this.audit.record(tx, {
        action: 'auth.sign_out',
        userId: auth.userId,
        meta,
        metadata: { deviceId: auth.deviceId },
      });
      return families;
    });
    await this.revocations.revoke([auth.sessionId, ...revoked]);
  }

  /** Signs out every device of the account. */
  async signOutEverywhere(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const revoked = await this.database.primary.transaction(async (tx) => {
      const families = await this.sessions.revokeTokens(tx, { userId: auth.userId }, 'sign_out');
      await this.sessions.revokeDevices(tx, { userId: auth.userId });
      await this.audit.record(tx, { action: 'auth.sign_out_all', userId: auth.userId, meta });
      return families;
    });
    await this.revocations.revoke([auth.sessionId, ...revoked]);
  }

  /**
   * Deletes the account (DPDP Act): personal data is removed at once and every session ends.
   * Needs a recent sign-in, so a stolen session alone cannot delete an account.
   */
  async deleteAccount(auth: AuthContext, meta: RequestMeta): Promise<void> {
    if (Math.floor(Date.now() / 1000) - auth.authTime > RECENT_AUTH_SECONDS) {
      throw new ForbiddenException(AuthErrorCode.ReauthenticationRequired);
    }
    const { families: revoked, listings } = await this.database.primary.transaction(async (tx) => {
      const user = await this.users.lockById(tx, auth.userId);
      if (user === undefined || user.status === 'deleted') {
        throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
      }
      // Step 17: orders in progress (unpaid, money held in escrow, disputes) must end first: the
      // other member and the payment provider still need this account.
      if (await hasOpenOrders(tx, auth.userId)) {
        throw new ConflictException(OrderErrorCode.OpenOrdersExist);
      }
      const families = await this.sessions.revokeTokens(
        tx,
        { userId: auth.userId },
        'account_deleted',
      );
      await this.sessions.revokeDevices(tx, { userId: auth.userId });
      await this.users.anonymise(tx, auth.userId);
      // Listings first (drafts erased, published ones archived): their photos and videos are
      // linked in listing_media. Media is personal data too: the worker removes the files.
      const ended = await this.listings.endAllOfSeller(tx, auth.userId);
      await this.media.markDeleted(tx, await this.media.liveIdsOf(tx, auth.userId));
      // Step 13 data: favourites, saved searches (each with an outbox event, so the worker drops
      // it from the percolator index), recently viewed and alerts; Step 16 notification settings
      // with the alerts (push tokens were cleared by revokeDevices above).
      // TODO(DPDP export): the data export (not built yet) must include these as well.
      await this.favorites.deleteAllOf(tx, auth.userId);
      await this.savedSearches.deleteAllOf(tx, auth.userId);
      await this.recentlyViewed.deleteAllOf(tx, auth.userId);
      await this.notifications.deleteAllOf(tx, auth.userId);
      // Step 14 chats are kept for the other member: the anonymised account shows as a deleted
      // user (no profile), and its chat photos are removed with the rest of its media above, so
      // those messages are left out of the chat. TODO(DPDP export): include the user's messages.
      await this.audit.record(tx, { action: 'account.deleted', userId: auth.userId, meta });
      return { families, listings: ended };
    });
    await this.revocations.revoke([auth.sessionId, ...revoked]);
    await this.listings.forgetCached(listings);
    await this.publicProfiles.invalidate(auth.userId);
  }

  /** The caller's own account. */
  async me(auth: AuthContext): Promise<AuthUser> {
    const account = await this.users.account(auth.userId);
    if (account?.status !== 'active') {
      throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
    }
    return toAuthUser(account);
  }

  // ---- Internals -------------------------------------------------------------------------------

  /**
   * Common end of every sign-in, in one transaction: resolve the account, register the device,
   * end that device's previous session, store the new refresh token, write the audit log.
   */
  private async signIn(
    method: SignInMethod,
    device: DeviceInfo,
    meta: RequestMeta,
    resolve: (tx: Tx) => Promise<ResolvedUser>,
  ): Promise<IssuedSession> {
    const now = new Date();
    const refresh = this.tokens.createRefreshToken();
    const refreshTokenExpiresAt = this.refreshExpiry(now);
    const familyId = randomUUID();

    const result = await this.database.primary.transaction(async (tx) => {
      const { user, isNewUser, revokedSessions = [] } = await resolve(tx);
      this.assertActive(user);
      const deviceRow = await this.sessions.upsertDevice(tx, user.id, device);
      const replaced = await this.sessions.revokeTokens(tx, { deviceId: deviceRow.id }, 'sign_out');
      await this.sessions.insertRefreshToken(tx, {
        userId: user.id,
        deviceId: deviceRow.id,
        familyId,
        tokenHash: refresh.hash,
        expiresAt: refreshTokenExpiresAt,
      });
      await this.audit.record(tx, {
        action: isNewUser ? 'auth.sign_up' : 'auth.sign_in',
        userId: user.id,
        meta,
        metadata: { method, deviceId: deviceRow.id, platform: device.platform },
      });
      const account = await this.users.account(user.id, tx);
      if (account === undefined) throw new Error('User vanished during sign-in');
      return {
        account,
        deviceId: deviceRow.id,
        isNewUser,
        ended: [...revokedSessions, ...replaced],
      };
    });

    try {
      await this.revocations.revoke(result.ended);
    } catch (error) {
      // The old refresh tokens are already revoked; only their access tokens (≤ 15 min) survive.
      this.logger.warn(
        `Could not mark replaced sessions revoked: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const access = await this.tokens.signAccessToken(
      {
        userId: result.account.id,
        role: result.account.role,
        sessionId: familyId,
        deviceId: result.deviceId,
        authTime: Math.floor(now.getTime() / 1000),
      },
      now,
    );
    return {
      session: {
        user: toAuthUser(result.account),
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        refreshToken: refresh.token,
        refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
        isNewUser: result.isNewUser,
      },
      refreshTokenExpiresAt,
      platform: device.platform,
    };
  }

  private assertActive(user: User): void {
    const blocked = blockedAccountError(user.status, user.suspendedUntil);
    if (blocked !== null) throw blocked;
    if (user.status !== 'active') throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
  }

  private refreshExpiry(now: Date): Date {
    return new Date(now.getTime() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  }
}
