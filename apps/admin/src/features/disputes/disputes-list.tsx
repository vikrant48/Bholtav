'use client';

import { adminSupportTicketsList } from '@bholtav/api-client';
import {
  SUPPORT_TICKET_STATUSES,
  type SupportTicket,
  type SupportTicketStatus,
} from '@bholtav/validation';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadMoreButton,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import styles from '@/features/settings/ops.module.css';
import { isTicketOpen, TICKET_KIND_LABELS, TICKET_STATUS_LABELS } from './ticket-outcomes';

export function statusTone(status: SupportTicketStatus): 'neutral' | 'good' | 'warn' | 'bad' {
  if (status === 'open') return 'bad';
  if (status === 'in_review') return 'warn';
  return status === 'closed' ? 'neutral' : 'good';
}

/** Support tickets (Secure Pay disputes and meetup problems), newest first. */
export function DisputesList() {
  const canView = useCan('disputes');
  const [status, setStatus] = useState<SupportTicketStatus | ''>('open');

  const tickets = useInfiniteQuery({
    queryKey: ['admin', 'support-tickets', 'list', status],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminSupportTicketsList({
          client: adminClient,
          query: {
            ...(status === '' ? {} : { status }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: canView,
  });

  if (!canView) return <NoAccess />;

  const rows: SupportTicket[] = tickets.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      <PageHeader
        title="Disputes"
        description="Secure Pay disputes and meetup problems reported by buyers and sellers."
        actions={
          <label className={styles.check}>
            Status
            <select
              className="input"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as SupportTicketStatus | '');
              }}
            >
              <option value="">All</option>
              {SUPPORT_TICKET_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {TICKET_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        }
      />
      {tickets.error === null ? null : <ErrorBanner error={tickets.error} />}
      {tickets.isSuccess && rows.length === 0 ? (
        <EmptyState text="No tickets with this status." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'created',
              header: 'Opened',
              render: (row) => formatDateTime(row.createdAt),
            },
            { key: 'kind', header: 'Kind', render: (row) => TICKET_KIND_LABELS[row.kind] },
            { key: 'reason', header: 'Reason', render: (row) => row.reason.replaceAll('_', ' ') },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <Badge tone={statusTone(row.status)}>{TICKET_STATUS_LABELS[row.status]}</Badge>
              ),
            },
            {
              key: 'open',
              header: '',
              render: (row) => (
                <Link href={`/disputes/${row.id}`}>
                  {isTicketOpen(row.status) ? 'Resolve' : 'View'}
                </Link>
              ),
            },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={tickets.hasNextPage}
        loading={tickets.isFetchingNextPage}
        onClick={() => {
          void tickets.fetchNextPage();
        }}
      />
    </div>
  );
}
