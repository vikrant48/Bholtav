'use client';

import { adminReportsList } from '@bholtav/api-client';
import {
  type AdminReport,
  type AdminReportsPage,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  type ReportStatus,
  type ReportTargetType,
} from '@bholtav/validation';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  Field,
  Loading,
  LoadMoreButton,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime, humanize } from '@/lib/format';
import { statusTone } from '../moderation/labels';

export const REPORTS_KEY = ['admin', 'reports'] as const;

function UserLink({ user }: { user: { id: string; displayName: string | null } }) {
  return <Link href={`/users/${user.id}`}>{user.displayName ?? 'No name'}</Link>;
}

/** Reports, newest first. Decisions are taken on the moderation case each report belongs to. */
export function ReportsPage() {
  const allowed = useCan('reports');
  const [status, setStatus] = useState<ReportStatus | ''>('open');
  const [targetType, setTargetType] = useState<ReportTargetType | ''>('');
  const query = useInfiniteQuery({
    queryKey: [...REPORTS_KEY, status, targetType],
    queryFn: async ({ pageParam }): Promise<AdminReportsPage> =>
      unwrap(
        await adminReportsList({
          client: adminClient,
          query: {
            status: status === '' ? undefined : status,
            targetType: targetType === '' ? undefined : targetType,
            cursor: pageParam,
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: allowed,
  });

  if (!allowed) return <NoAccess />;
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      <PageHeader
        title="Reports"
        description="Reports from users, newest first. Open the case to decide."
      />
      <div className="toolbar">
        <Field label="Status">
          <select
            className="input"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ReportStatus | '');
            }}
          >
            <option value="">All</option>
            {REPORT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Target">
          <select
            className="input"
            value={targetType}
            onChange={(event) => {
              setTargetType(event.target.value as ReportTargetType | '');
            }}
          >
            <option value="">Listings and users</option>
            {REPORT_TARGET_TYPES.map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBanner error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState text="No reports." />
      ) : (
        <DataTable<AdminReport>
          caption="Reports"
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'reason',
              header: 'Reason',
              render: (row) => (
                <div>
                  <strong>{humanize(row.reason)}</strong>
                  {row.description === null ? null : (
                    <p className="muted" style={{ margin: 0 }}>
                      {row.description}
                    </p>
                  )}
                </div>
              ),
            },
            {
              key: 'target',
              header: 'Reported',
              render: (row) =>
                row.listing === null ? (
                  <span>
                    User <UserLink user={row.reportedUser} />
                  </span>
                ) : (
                  <span>
                    {row.listing.title ?? 'Untitled listing'}{' '}
                    <Badge tone={statusTone(row.listing.status)}>
                      {humanize(row.listing.status)}
                    </Badge>
                    <br />
                    <span className="muted">
                      Seller <UserLink user={row.reportedUser} />
                    </span>
                  </span>
                ),
            },
            {
              key: 'reporter',
              header: 'Reporter',
              render: (row) => <UserLink user={row.reporter} />,
            },
            { key: 'created', header: 'Reported', render: (row) => formatDateTime(row.createdAt) },
            {
              key: 'status',
              header: 'Status',
              render: (row) => <Badge tone={statusTone(row.status)}>{humanize(row.status)}</Badge>,
            },
            {
              key: 'case',
              header: 'Case',
              render: (row) =>
                row.caseId === null ? (
                  <span className="muted">–</span>
                ) : (
                  <Link href={`/moderation/${row.caseId}`}>Open case</Link>
                ),
            },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={query.hasNextPage}
        loading={query.isFetchingNextPage}
        onClick={() => {
          void query.fetchNextPage();
        }}
      />
    </div>
  );
}
