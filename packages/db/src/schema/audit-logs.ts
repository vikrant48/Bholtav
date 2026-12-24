import { sql } from 'drizzle-orm';
import { check, index, inet, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { auditActorTypeEnum } from './enums.js';

/**
 * Append-only record of security-relevant actions (sign-ins, role changes, admin actions, ...).
 *
 * Partitioned by month on `created_at` (brief §4): the migration creates the table with
 * `PARTITION BY RANGE (created_at)`, a default partition and monthly partitions, and the worker's
 * maintenance job creates upcoming months. A trigger rejects UPDATE and DELETE; old data is
 * removed by dropping whole partitions. `actor_user_id` has no foreign key on purpose: the log
 * must outlive the rows it mentions.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id')
      .notNull()
      .default(sql`uuid_generate_v7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    actorType: auditActorTypeEnum('actor_type').notNull(),
    actorUserId: uuid('actor_user_id'),
    /** Dotted lowercase name, e.g. `auth.sign_in`, `admin.user_suspended`. */
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // The partition key must be part of the primary key.
    primaryKey({ name: 'audit_logs_pkey', columns: [t.createdAt, t.id] }),
    index('audit_logs_actor_user_id_idx').on(t.actorUserId, t.createdAt),
    index('audit_logs_entity_idx').on(t.entityType, t.entityId, t.createdAt),
    // Admin audit log viewer filtered by action (Step 20).
    index('audit_logs_action_idx').on(t.action, t.createdAt),
    check('audit_logs_action_check', sql`${t.action} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)+$'`),
    check('audit_logs_actor_check', sql`(${t.actorType} = 'system') = (${t.actorUserId} IS NULL)`),
    check(
      'audit_logs_entity_check',
      sql`(${t.entityType} IS NULL) = (${t.entityId} IS NULL)
        AND char_length(${t.entityType}) <= 64 AND char_length(${t.entityId}) <= 128`,
    ),
    check('audit_logs_user_agent_check', sql`char_length(${t.userAgent}) <= 512`),
    check('audit_logs_request_id_check', sql`char_length(${t.requestId}) <= 128`),
    check('audit_logs_metadata_check', sql`jsonb_typeof(${t.metadata}) = 'object'`),
  ],
);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
