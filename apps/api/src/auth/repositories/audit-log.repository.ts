import { Injectable } from '@nestjs/common';
import { auditLogs, type Db, type Tx } from '@bholtav/db';
import type { RequestMeta } from '../auth.types.js';

export interface AuditEntry {
  /** Dotted lowercase action, e.g. `auth.sign_in`. */
  readonly action: string;
  readonly userId: string;
  readonly meta: RequestMeta;
  readonly metadata?: Record<string, unknown>;
}

/** Any audit log entry (admin panel actions, Step 20). */
export interface GenericAuditEntry {
  /** `admin`: a moderator or admin acted; `system`: no person (then no actor). */
  readonly actorType: 'user' | 'admin' | 'system';
  readonly actorUserId: string | null;
  /** Dotted lowercase action, e.g. `admin.user_banned`. */
  readonly action: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly meta: RequestMeta | null;
  /** Never secrets, full PAN / bank account / phone numbers. */
  readonly metadata?: Record<string, unknown>;
}

/** Security events of the auth module and the admin panel (append-only audit_logs). */
@Injectable()
export class AuditLogRepository {
  async write(executor: Db | Tx, entry: GenericAuditEntry): Promise<void> {
    await executor.insert(auditLogs).values({
      actorType: entry.actorType,
      actorUserId: entry.actorType === 'system' ? null : entry.actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityType === null ? null : entry.entityId,
      ip: entry.meta?.ip ?? null,
      userAgent: entry.meta?.userAgent ?? null,
      requestId: entry.meta?.requestId ?? null,
      metadata: entry.metadata ?? {},
    });
  }

  async record(executor: Db | Tx, entry: AuditEntry): Promise<void> {
    await executor.insert(auditLogs).values({
      actorType: 'user',
      actorUserId: entry.userId,
      action: entry.action,
      entityType: 'user',
      entityId: entry.userId,
      ip: entry.meta.ip,
      userAgent: entry.meta.userAgent,
      requestId: entry.meta.requestId,
      metadata: entry.metadata ?? {},
    });
  }
}
