import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { UserRole } from '@bholtav/shared-types';
import {
  ADMIN_AUDIT_ACTIONS,
  AdminErrorCode,
  canChangeRole,
  canResetMfa,
  isStaffRole,
  type StaffList,
  type StaffMember,
  UserProfileErrorCode,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { AuditLogRepository } from '../../auth/repositories/audit-log.repository.js';
import { SessionRevocations } from '../../auth/session-revocations.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { ADMIN_WRITE_LIMIT } from '../admin.constants.js';
import { AdminAuthService } from '../auth/admin-auth.service.js';
import { type StaffRecord, StaffAuthRepository } from '../auth/staff-auth.repository.js';

function toStaffMember(record: StaffRecord): StaffMember | null {
  if (!isStaffRole(record.role)) return null;
  return {
    id: record.id,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    mfaEnabled: record.mfaEnabled,
    createdAt: record.createdAt.toISOString(),
  };
}

/**
 * Staff accounts (Step 20, user decision: two roles, the first admin from `pnpm admin:create`):
 * admins promote existing users to moderator or admin, demote them (never themselves, never the
 * last admin) and reset a staff member's 2FA. A demotion or reset ends that member's admin panel
 * sessions at once; a demotion to `user` also removes their 2FA. App sessions keep the old role
 * claim until their access token is refreshed (≤ 15 min); the app routes do not use it.
 */
@Injectable()
export class AdminStaffService {
  constructor(
    private readonly staff: StaffAuthRepository,
    private readonly revocations: SessionRevocations,
    private readonly audit: AuditLogRepository,
    private readonly adminAuth: AdminAuthService,
    private readonly limiter: RateLimiter,
  ) {}

  async list(): Promise<StaffList> {
    const rows = await this.staff.staffList();
    return {
      items: rows.map(toStaffMember).filter((member): member is StaffMember => member !== null),
    };
  }

  async setRole(
    admin: AuthContext,
    userId: string,
    role: UserRole,
    meta: RequestMeta,
  ): Promise<void> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    const ended = await this.staff.primary.transaction(async (tx) => {
      // Admins first (a fixed lock order), then the target.
      const adminCount = await this.staff.lockAdminCount(tx);
      const user = await this.staff.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted') {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      const rule = canChangeRole({
        actorId: admin.userId,
        targetId: userId,
        currentRole: user.role,
        newRole: role,
        adminCount,
      });
      if (!rule.ok) throw new ConflictException(rule.code);
      if (user.role === role) return [];
      // Staff must be able to sign in to the panel: an active account only.
      if (isStaffRole(role) && user.status !== 'active') {
        throw new ConflictException(AdminErrorCode.InvalidUserState);
      }
      await this.staff.setRole(tx, userId, role);
      let families: string[] = [];
      const demoted = user.role === 'admin' && role !== 'admin';
      if (demoted || role === 'user') {
        families = await this.adminAuth.endAdminSessions(tx, userId);
      }
      if (role === 'user') await this.staff.deleteMfa(tx, userId);
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.StaffRoleChanged,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: { from: user.role, to: role },
      });
      return families;
    });
    await this.revocations.revoke(ended);
  }

  async resetMfa(admin: AuthContext, userId: string, meta: RequestMeta): Promise<void> {
    const rule = canResetMfa(admin.userId, userId);
    if (!rule.ok) throw new ConflictException(rule.code);
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    const ended = await this.staff.primary.transaction(async (tx) => {
      const user = await this.staff.lockUser(tx, userId);
      if (user === undefined || user.status === 'deleted' || !isStaffRole(user.role)) {
        throw new NotFoundException(UserProfileErrorCode.NotFound);
      }
      const removed = await this.staff.deleteMfa(tx, userId);
      const families = await this.adminAuth.endAdminSessions(tx, userId);
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.StaffMfaReset,
        entityType: 'user',
        entityId: userId,
        meta,
        metadata: { hadMfa: removed },
      });
      return families;
    });
    await this.revocations.revoke(ended);
  }
}
