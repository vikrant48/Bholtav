import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  type BannedTermRow,
  bannedTerms,
  type Database,
  desc,
  eq,
  sql,
  type SQL,
} from '@bholtav/db';
import {
  ADMIN_AUDIT_ACTIONS,
  type AdminBannedTerm,
  type AdminBannedTermsPage,
  type AdminBannedTermsQuery,
  AdminErrorCode,
  type CreateBannedTermRequest,
  normalizeForModeration,
  type UpdateBannedTermRequest,
  ValidationMessage,
} from '@bholtav/validation';
import type { AuthContext, RequestMeta } from '../../auth/auth.types.js';
import { AuditLogRepository } from '../../auth/repositories/audit-log.repository.js';
import { afterKeyset, exactTimestamp } from '../../common/keyset.js';
import { createValidationException } from '../../common/validation-exception.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.service.js';
import { ADMIN_WRITE_LIMIT } from '../admin.constants.js';
import { decodeTimeCursor, timePage } from '../rows.js';

function toAdminBannedTerm(row: BannedTermRow): AdminBannedTerm {
  return {
    id: row.id,
    term: row.term,
    normalized: row.normalized,
    severity: row.severity,
    category: row.category,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const PG_UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
  const cause = (error as { cause?: unknown }).cause ?? error;
  return (cause as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

/**
 * The banned-term list of the automatic listing review (admins only, Step 20). Terms are stored
 * normalised (`normalizeForModeration`, as the worker matches them); a term is switched off
 * rather than deleted. The worker reads the active terms again within 60 s
 * (BANNED_TERMS_CACHE_MS). `pnpm db:seed-moderation` only adds missing terms, so edits stay.
 */
@Injectable()
export class AdminBannedTermsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditLogRepository,
    private readonly limiter: RateLimiter,
  ) {}

  /** Newest first; `q` matches the beginning of the normalised term. */
  async list(query: AdminBannedTermsQuery): Promise<AdminBannedTermsPage> {
    const after = decodeTimeCursor(query.cursor);
    const conditions: SQL[] = [];
    if (query.q !== undefined) {
      const prefix = normalizeForModeration(query.q).replace(/[\\%_]/g, (char) => `\\${char}`);
      conditions.push(sql`${bannedTerms.normalized} LIKE ${`${prefix}%`}`);
    }
    if (after !== null) conditions.push(afterKeyset(bannedTerms.createdAt, bannedTerms.id, after));
    const rows = await this.database.replica
      .select({ row: bannedTerms, exact: exactTimestamp(bannedTerms.createdAt) })
      .from(bannedTerms)
      .where(conditions.length === 0 ? undefined : and(...conditions))
      .orderBy(desc(bannedTerms.createdAt), desc(bannedTerms.id))
      .limit(query.limit + 1);
    return timePage(
      rows,
      query.limit,
      (item) => ({ t: item.exact, id: item.row.id }),
      (item) => toAdminBannedTerm(item.row),
    );
  }

  async create(
    admin: AuthContext,
    input: CreateBannedTermRequest,
    meta: RequestMeta,
  ): Promise<AdminBannedTerm> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    const normalized = normalizeForModeration(input.term);
    if (normalized.length === 0) {
      throw createValidationException([{ message: ValidationMessage.Invalid, path: ['term'] }]);
    }
    try {
      return await this.database.primary.transaction(async (tx) => {
        const [row] = await tx
          .insert(bannedTerms)
          .values({
            term: input.term,
            normalized,
            severity: input.severity,
            category: input.category,
          })
          .returning();
        if (row === undefined) throw new Error('banned term insert returned no row');
        await this.audit.write(tx, {
          actorType: 'admin',
          actorUserId: admin.userId,
          action: ADMIN_AUDIT_ACTIONS.BannedTermCreated,
          entityType: 'banned_term',
          entityId: row.id,
          meta,
          metadata: { term: row.term, severity: row.severity, category: row.category },
        });
        return toAdminBannedTerm(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(AdminErrorCode.BannedTermExists);
      throw error;
    }
  }

  async update(
    admin: AuthContext,
    id: string,
    input: UpdateBannedTermRequest,
    meta: RequestMeta,
  ): Promise<AdminBannedTerm> {
    await this.limiter.consume('admin:write', admin.userId, ADMIN_WRITE_LIMIT);
    return this.database.primary.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(bannedTerms)
        .where(eq(bannedTerms.id, id))
        .for('update');
      if (before === undefined) throw new NotFoundException(AdminErrorCode.BannedTermNotFound);
      const [row] = await tx
        .update(bannedTerms)
        .set({ ...input, updatedAt: sql`now()` })
        .where(eq(bannedTerms.id, id))
        .returning();
      if (row === undefined) throw new NotFoundException(AdminErrorCode.BannedTermNotFound);
      await this.audit.write(tx, {
        actorType: 'admin',
        actorUserId: admin.userId,
        action: ADMIN_AUDIT_ACTIONS.BannedTermUpdated,
        entityType: 'banned_term',
        entityId: id,
        meta,
        metadata: {
          term: row.term,
          before: { severity: before.severity, category: before.category, active: before.active },
          after: { severity: row.severity, category: row.category, active: row.active },
        },
      });
      return toAdminBannedTerm(row);
    });
  }
}
