import { USER_ROLES, type UserRole } from '@bholtav/shared-types';
import { AdminErrorCode, canChangeRole, canResetMfa, type StaffMember } from '@bholtav/validation';

export const ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  user: 'User (no panel access)',
  moderator: 'Moderator',
  admin: 'Admin',
};

const RULE_TEXT: Partial<Record<AdminErrorCode, string>> = {
  [AdminErrorCode.CannotChangeOwnRole]: 'You cannot change your own role or 2FA.',
  [AdminErrorCode.LastAdmin]: 'The last admin cannot be demoted.',
};

export interface RoleChoice {
  readonly role: UserRole;
  readonly allowed: boolean;
  /** Why it is not allowed (same rule as the API: `canChangeRole`). */
  readonly reason?: string;
}

/** The roles an admin may give a staff member, mirroring the API's `canChangeRole`. */
export function roleChoices(
  actorId: string,
  member: StaffMember,
  adminCount: number,
): RoleChoice[] {
  return USER_ROLES.map((role) => {
    if (role === member.role) return { role, allowed: true };
    const rule = canChangeRole({
      actorId,
      targetId: member.id,
      currentRole: member.role,
      newRole: role,
      adminCount,
    });
    return rule.ok
      ? { role, allowed: true }
      : { role, allowed: false, reason: RULE_TEXT[rule.code] };
  });
}

/** Why the 2FA reset is refused, or null when allowed (`canResetMfa`). */
export function resetMfaBlocked(actorId: string, member: StaffMember): string | null {
  const rule = canResetMfa(actorId, member.id);
  return rule.ok ? null : (RULE_TEXT[rule.code] ?? 'Not allowed.');
}
