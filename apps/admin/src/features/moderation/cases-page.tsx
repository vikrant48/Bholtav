'use client';

import { adminModerationListCases } from '@bholtav/api-client';
import {
  type CasesPage,
  MODERATION_CASE_KINDS,
  MODERATION_CASE_STATUSES,
  type ModerationCaseKind,
  type ModerationCaseStatus,
  type ModerationCaseSummary,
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
import { CASE_KIND_LABELS, statusTone } from './labels';

export const CASES_KEY = ['admin', 'moderation', 'cases'] as const;

export function CasesPageView() {
  const allowed = useCan('moderation');
  const [status, setStatus] = useState<ModerationCaseStatus>('open');
  const [kind, setKind] = useState<ModerationCaseKind | ''>('');
  const query = useInfiniteQuery({
    queryKey: [...CASES_KEY, status, kind],
    queryFn: async ({ pageParam }): Promise<CasesPage> =>
      unwrap(
        await adminModerationListCases({
          client: adminClient,
          query: { status, kind: kind === '' ? undefined : kind, cursor: pageParam },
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
        title="Moderation queue"
        description="Listings held for review and reported listings or users. Oldest first."
      />
      <div className="toolbar">
        <Field label="Status">
          <select
            className="input"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as ModerationCaseStatus);
            }}
          >
            {MODERATION_CASE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kind">
          <select
            className="input"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as ModerationCaseKind | '');
            }}
          >
            <option value="">All kinds</option>
            {MODERATION_CASE_KINDS.map((value) => (
              <option key={value} value={value}>
                {CASE_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorBanner error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState text={status === 'open' ? 'The queue is empty.' : 'No cases.'} />
      ) : (
        <DataTable<ModerationCaseSummary>
          caption="Moderation cases"
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'kind',
              header: 'Case',
              render: (row) => (
                <Link href={`/moderation/${row.id}`}>{CASE_KIND_LABELS[row.kind]}</Link>
              ),
            },
            {
              key: 'reasons',
              header: 'Reasons',
              render: (row) =>
                row.reasons.length === 0 ? (
                  <span className="muted">–</span>
                ) : (
                  <div className="row">
                    {row.reasons.map((reason, index) => (
                      <Badge key={`${reason.code}-${String(index)}`} tone="warn">
                        {humanize(reason.code)}
                      </Badge>
                    ))}
                  </div>
                ),
            },
            { key: 'reports', header: 'Open reports', render: (row) => row.openReports },
            { key: 'opened', header: 'Opened', render: (row) => formatDateTime(row.openedAt) },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <Badge tone={statusTone(row.resolution ?? row.status)}>
                  {humanize(row.resolution ?? row.status)}
                </Badge>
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
