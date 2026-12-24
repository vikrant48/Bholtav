'use client';

import { adminUsersSearch } from '@bholtav/api-client';
import {
  ACCOUNT_STATUSES,
  type AccountStatus,
  USER_ROLES,
  type UserRole,
} from '@bholtav/shared-types';
import type { AdminUserSummary, AdminUsersPage } from '@bholtav/validation';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type SubmitEvent, useState } from 'react';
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
import { formatDate, formatDateTime, humanize } from '@/lib/format';
import { statusTone } from '../moderation/labels';

export const USERS_KEY = ['admin', 'users'] as const;

interface Filters {
  q: string;
  status: AccountStatus | '';
  role: UserRole | '';
}

/** User search: ID, email, phone (exact or last 4+ digits) or the start of a display name. */
export function UsersPage() {
  const allowed = useCan('users');
  const [draft, setDraft] = useState<Filters>({ q: '', status: '', role: '' });
  const [filters, setFilters] = useState<Filters>(draft);
  const query = useInfiniteQuery({
    queryKey: [...USERS_KEY, 'search', filters],
    queryFn: async ({ pageParam }): Promise<AdminUsersPage> =>
      unwrap(
        await adminUsersSearch({
          client: adminClient,
          query: {
            q: filters.q.trim() === '' ? undefined : filters.q.trim(),
            status: filters.status === '' ? undefined : filters.status,
            role: filters.role === '' ? undefined : filters.role,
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

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters(draft);
  }

  return (
    <div className="stack">
      <PageHeader title="Users" description="Find an account by ID, email, phone or name." />
      <form className="toolbar" onSubmit={submit} role="search">
        <Field label="Search">
          <input
            className="input"
            type="search"
            name="q"
            maxLength={100}
            placeholder="ID, email, phone or last 4 digits, name"
            value={draft.q}
            onChange={(event) => {
              setDraft({ ...draft, q: event.target.value });
            }}
          />
        </Field>
        <Field label="Status">
          <select
            className="input"
            value={draft.status}
            onChange={(event) => {
              setDraft({ ...draft, status: event.target.value as AccountStatus | '' });
            }}
          >
            <option value="">Any</option>
            {ACCOUNT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Role">
          <select
            className="input"
            value={draft.role}
            onChange={(event) => {
              setDraft({ ...draft, role: event.target.value as UserRole | '' });
            }}
          >
            <option value="">Any</option>
            {USER_ROLES.map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-primary">
          Search
        </button>
      </form>
      <ErrorBanner error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState text="No users match." />
      ) : (
        <DataTable<AdminUserSummary>
          caption="Users"
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (row) => (
                <Link href={`/users/${row.id}`}>{row.displayName ?? 'No name'}</Link>
              ),
            },
            { key: 'email', header: 'Email', render: (row) => row.email ?? '–' },
            { key: 'phone', header: 'Phone', render: (row) => row.phoneMasked ?? '–' },
            { key: 'role', header: 'Role', render: (row) => humanize(row.role) },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <span>
                  <Badge tone={statusTone(row.status)}>{humanize(row.status)}</Badge>
                  {row.suspendedUntil === null ? null : (
                    <span className="muted"> until {formatDateTime(row.suspendedUntil)}</span>
                  )}
                </span>
              ),
            },
            { key: 'created', header: 'Joined', render: (row) => formatDate(row.createdAt) },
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
