'use client';

import { adminAuditLogsList } from '@bholtav/api-client';
import type { AuditLogEntry } from '@bholtav/validation';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  DataTable,
  EmptyState,
  ErrorBanner,
  Field,
  LoadMoreButton,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import styles from '@/features/settings/ops.module.css';
import {
  auditQuery,
  EMPTY_AUDIT_FILTERS,
  type AuditFilters,
  type AuditQuery,
} from './audit-filters';

const FILTER_LABELS: Readonly<Record<keyof AuditFilters, string>> = {
  actorUserId: 'Actor user ID',
  action: 'Action (e.g. admin.user_banned)',
  entityType: 'Entity type',
  entityId: 'Entity ID',
};

/** Every admin, moderator and system action, newest first (admin only). */
export function AuditLogPage({ initialFilters }: { initialFilters: AuditFilters }) {
  const canView = useCan('audit_logs');
  const [form, setForm] = useState<AuditFilters>(initialFilters);
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  const [query, setQuery] = useState<AuditQuery>(() => {
    const parsed = auditQuery(initialFilters);
    return parsed.ok ? parsed.query : {};
  });

  const logs = useInfiniteQuery({
    queryKey: ['admin', 'audit-logs', query],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminAuditLogsList({
          client: adminClient,
          query: { ...query, ...(pageParam === undefined ? {} : { cursor: pageParam }) },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: canView,
  });

  if (!canView) return <NoAccess />;

  const rows: AuditLogEntry[] = logs.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      <PageHeader title="Audit log" description="Newest first. Metadata never holds secrets." />
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = auditQuery(form);
          if (!parsed.ok) {
            setInvalid(parsed.invalid);
            return;
          }
          setInvalid([]);
          setQuery(parsed.query);
        }}
      >
        <div className="row">
          {(Object.keys(FILTER_LABELS) as (keyof AuditFilters)[]).map((key) => (
            <Field
              key={key}
              label={FILTER_LABELS[key]}
              error={invalid.includes(key) ? 'Invalid value.' : undefined}
            >
              <input
                className="input"
                value={form[key]}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((current) => ({ ...current, [key]: value }));
                }}
              />
            </Field>
          ))}
          <button type="submit" className="btn btn-primary">
            Filter
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setForm(EMPTY_AUDIT_FILTERS);
              setInvalid([]);
              setQuery({});
            }}
          >
            Clear
          </button>
        </div>
      </form>
      {logs.error === null ? null : <ErrorBanner error={logs.error} />}
      {logs.isSuccess && rows.length === 0 ? (
        <EmptyState text="No audit entries match." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            { key: 'at', header: 'Time', render: (row) => formatDateTime(row.createdAt) },
            {
              key: 'actor',
              header: 'Actor',
              render: (row) =>
                row.actorUserId === null ? (
                  row.actorType
                ) : (
                  <Link href={`/users/${row.actorUserId}`}>
                    {row.actorType} {row.actorUserId.slice(0, 8)}
                  </Link>
                ),
            },
            { key: 'action', header: 'Action', render: (row) => <code>{row.action}</code> },
            {
              key: 'entity',
              header: 'Entity',
              render: (row) =>
                row.entityType === null ? '—' : `${row.entityType} ${row.entityId ?? ''}`,
            },
            {
              key: 'request',
              header: 'Request',
              render: (row) => (
                <span className="muted">
                  {row.ip ?? '—'}
                  {row.requestId === null ? null : (
                    <>
                      <br />
                      {row.requestId}
                    </>
                  )}
                </span>
              ),
            },
            {
              key: 'metadata',
              header: 'Details',
              render: (row) =>
                Object.keys(row.metadata).length === 0 ? (
                  '—'
                ) : (
                  <pre className={styles.json}>{JSON.stringify(row.metadata, null, 2)}</pre>
                ),
            },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={logs.hasNextPage}
        loading={logs.isFetchingNextPage}
        onClick={() => {
          void logs.fetchNextPage();
        }}
      />
    </div>
  );
}
