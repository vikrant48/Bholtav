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

/** Security events of the auth module (append-only audit_logs). */
@Injectable()
export class AuditLogRepository {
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
