'use client';

import {
  adminPayoutsListAccounts,
  adminPayoutsListEscrow,
  adminPayoutsListFailures,
} from '@bholtav/api-client';
import {
  PAYOUT_ACCOUNT_STATUSES,
  type AdminEscrowOrder,
  type AdminPaymentFailure,
  type AdminPayoutAccount,
  type PayoutAccountStatus,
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
import { formatDateTime, formatPaise } from '@/lib/format';
import styles from '@/features/settings/ops.module.css';

type Tab = 'accounts' | 'escrow' | 'failures';

const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'accounts', label: 'Payout accounts' },
  { id: 'escrow', label: 'Held in escrow' },
  { id: 'failures', label: 'Failed releases and refunds' },
];

const ACCOUNT_TONES: Readonly<Record<PayoutAccountStatus, 'neutral' | 'good' | 'warn' | 'bad'>> = {
  created: 'neutral',
  under_review: 'warn',
  needs_clarification: 'warn',
  activated: 'good',
  suspended: 'bad',
  rejected: 'bad',
};

const dateOrDash = (iso: string | null): string => (iso === null ? '—' : formatDateTime(iso));
const userLink = (id: string | null) =>
  id === null ? '—' : <Link href={`/users/${id}`}>{id.slice(0, 8)}</Link>;

/** Read-only payouts view (admin only): KYC accounts, escrow and failed money movements. */
export function PayoutsPage() {
  const canView = useCan('payouts');
  const [tab, setTab] = useState<Tab>('accounts');

  if (!canView) return <NoAccess />;

  return (
    <div className="stack">
      <PageHeader
        title="Payouts"
        description="Seller payout accounts (masked), Secure Pay money held in escrow, and failed releases or refunds. Read-only."
      />
      <div className="tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="tab"
            aria-pressed={tab === item.id}
            onClick={() => {
              setTab(item.id);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === 'accounts' ? <AccountsTab /> : null}
      {tab === 'escrow' ? <EscrowTab /> : null}
      {tab === 'failures' ? <FailuresTab /> : null}
    </div>
  );
}

function AccountsTab() {
  const [status, setStatus] = useState<PayoutAccountStatus | ''>('');
  const accounts = useInfiniteQuery({
    queryKey: ['admin', 'payouts', 'accounts', status],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminPayoutsListAccounts({
          client: adminClient,
          query: {
            ...(status === '' ? {} : { status }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows: AdminPayoutAccount[] = accounts.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      <label className={styles.check}>
        Status
        <select
          className="input"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as PayoutAccountStatus | '');
          }}
        >
          <option value="">All</option>
          {PAYOUT_ACCOUNT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {value.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      {accounts.error === null ? null : <ErrorBanner error={accounts.error} />}
      {accounts.isSuccess && rows.length === 0 ? (
        <EmptyState text="No payout accounts." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.userId}
          columns={[
            {
              key: 'seller',
              header: 'Seller',
              render: (row) => (
                <Link href={`/users/${row.userId}`}>
                  {row.displayName ?? row.userId.slice(0, 8)}
                </Link>
              ),
            },
            { key: 'legal', header: 'Legal name', render: (row) => row.legalName },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <Badge tone={ACCOUNT_TONES[row.status]}>{row.status.replaceAll('_', ' ')}</Badge>
              ),
            },
            { key: 'pan', header: 'PAN', render: (row) => `•••• ${row.panLast4}` },
            {
              key: 'bank',
              header: 'Bank account',
              render: (row) => `•••• ${row.bankAccountLast4} · ${row.ifsc}`,
            },
            {
              key: 'securePay',
              header: 'Secure Pay',
              render: (row) => (row.securePayEnabled ? 'On' : 'Off'),
            },
            {
              key: 'requirements',
              header: 'Needs clarification',
              render: (row) =>
                row.requirements.length === 0
                  ? '—'
                  : row.requirements
                      .map((item) =>
                        item.reason === null ? item.field : `${item.field} (${item.reason})`,
                      )
                      .join(', '),
            },
            { key: 'updated', header: 'Updated', render: (row) => formatDateTime(row.updatedAt) },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={accounts.hasNextPage}
        loading={accounts.isFetchingNextPage}
        onClick={() => {
          void accounts.fetchNextPage();
        }}
      />
    </div>
  );
}

function EscrowTab() {
  const escrow = useInfiniteQuery({
    queryKey: ['admin', 'payouts', 'escrow'],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminPayoutsListEscrow({
          client: adminClient,
          query: pageParam === undefined ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows: AdminEscrowOrder[] = escrow.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      {escrow.error === null ? null : <ErrorBanner error={escrow.error} />}
      {escrow.isSuccess && rows.length === 0 ? (
        <EmptyState text="No money is held in escrow." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.orderId}
          columns={[
            {
              key: 'listing',
              header: 'Listing',
              render: (row) => row.listing.title ?? row.listing.id.slice(0, 8),
            },
            {
              key: 'status',
              header: 'Status',
              render: (row) => (
                <Badge tone={row.status === 'disputed' ? 'bad' : 'neutral'}>{row.status}</Badge>
              ),
            },
            { key: 'buyer', header: 'Buyer', render: (row) => userLink(row.buyerId) },
            { key: 'seller', header: 'Seller', render: (row) => userLink(row.sellerId) },
            {
              key: 'amount',
              header: 'Price / total',
              render: (row) => `${formatPaise(row.pricePaise)} / ${formatPaise(row.totalPaise)}`,
            },
            { key: 'paid', header: 'Paid', render: (row) => formatDateTime(row.paidAt) },
            {
              key: 'handover',
              header: 'Handed over',
              render: (row) =>
                row.handedOverAt === null
                  ? `Not yet (deadline ${dateOrDash(row.handoverDeadlineAt)})`
                  : formatDateTime(row.handedOverAt),
            },
            {
              key: 'release',
              header: 'Release due',
              render: (row) =>
                row.releaseAt === null
                  ? row.status === 'disputed'
                    ? 'On hold (dispute)'
                    : '—'
                  : formatDateTime(row.releaseAt),
            },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={escrow.hasNextPage}
        loading={escrow.isFetchingNextPage}
        onClick={() => {
          void escrow.fetchNextPage();
        }}
      />
    </div>
  );
}

function FailuresTab() {
  const failures = useInfiniteQuery({
    queryKey: ['admin', 'payouts', 'failures'],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminPayoutsListFailures({
          client: adminClient,
          query: pageParam === undefined ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows: AdminPaymentFailure[] = failures.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      {failures.error === null ? null : <ErrorBanner error={failures.error} />}
      {failures.isSuccess && rows.length === 0 ? (
        <EmptyState text="No failed releases or refunds." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            { key: 'at', header: 'Time', render: (row) => formatDateTime(row.createdAt) },
            {
              key: 'kind',
              header: 'Failure',
              render: (row) => (
                <Badge tone="bad">
                  {row.kind === 'transfer_failed' ? 'Release failed' : 'Refund failed'}
                </Badge>
              ),
            },
            { key: 'order', header: 'Order', render: (row) => row.orderId?.slice(0, 8) ?? '—' },
            { key: 'user', header: 'User', render: (row) => userLink(row.userId) },
            {
              key: 'amount',
              header: 'Amount',
              render: (row) => (row.amountPaise === null ? '—' : formatPaise(row.amountPaise)),
            },
            { key: 'status', header: 'Status', render: (row) => row.status ?? '—' },
            { key: 'error', header: 'Error', render: (row) => row.errorCode ?? '—' },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={failures.hasNextPage}
        loading={failures.isFetchingNextPage}
        onClick={() => {
          void failures.fetchNextPage();
        }}
      />
    </div>
  );
}
