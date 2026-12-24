'use client';

import { adminSupportTicketsGet, adminSupportTicketsResolve } from '@bholtav/api-client';
import {
  MAX_RESOLUTION_NOTE_LENGTH,
  type AdminSupportTicketDetail,
  type TicketOutcome,
} from '@bholtav/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  ErrorBanner,
  Loading,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime, formatPaise } from '@/lib/format';
import styles from '@/features/settings/ops.module.css';
import { statusTone } from './disputes-list';
import {
  outcomeActions,
  TICKET_KIND_LABELS,
  TICKET_STATUS_LABELS,
  type OutcomeAction,
} from './ticket-outcomes';

type PaymentEvent = AdminSupportTicketDetail['paymentEvents'][number];

const dateOrDash = (iso: string | null): string => (iso === null ? '—' : formatDateTime(iso));

function UserLink({ user }: { user: AdminSupportTicketDetail['buyer'] }) {
  if (user === null) return <>—</>;
  return <Link href={`/users/${user.id}`}>{user.displayName ?? user.id}</Link>;
}

/** One support ticket: its order, both members, the payment trail and the resolve actions. */
export function TicketDetail({ id }: { id: string }) {
  const canView = useCan('disputes');
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<OutcomeAction | null>(null);

  const ticket = useQuery({
    queryKey: ['admin', 'support-tickets', 'detail', id],
    queryFn: async () =>
      unwrap(await adminSupportTicketsGet({ client: adminClient, path: { id } })),
    enabled: canView,
  });

  const resolve = useMutation({
    mutationFn: async (input: { outcome: TicketOutcome; note: string }) =>
      unwrap(await adminSupportTicketsResolve({ client: adminClient, path: { id }, body: input })),
    onSuccess: async () => {
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'support-tickets'] });
    },
  });

  if (!canView) return <NoAccess />;
  if (ticket.error !== null) return <ErrorBanner error={ticket.error} />;
  if (ticket.data === undefined) return <Loading />;

  const detail: AdminSupportTicketDetail = ticket.data;
  const actions = outcomeActions(detail.kind, detail.allowedOutcomes);
  const order = detail.order;

  return (
    <div className="stack">
      <PageHeader
        title={`${TICKET_KIND_LABELS[detail.kind]} · ${detail.reason.replaceAll('_', ' ')}`}
        description={`Opened ${formatDateTime(detail.createdAt)}`}
        actions={<Link href="/disputes">All disputes</Link>}
      />

      <section className="card">
        <h2 className={styles.cardTitle}>Ticket</h2>
        <dl className="kv">
          <dt>Status</dt>
          <dd>
            <Badge tone={statusTone(detail.status)}>{TICKET_STATUS_LABELS[detail.status]}</Badge>
          </dd>
          <dt>Opened by</dt>
          <dd>
            <Link href={`/users/${detail.openedBy}`}>
              {detail.openedBy === detail.buyer?.id
                ? 'Buyer'
                : detail.openedBy === detail.seller?.id
                  ? 'Seller'
                  : detail.openedBy}
            </Link>
          </dd>
          <dt>Description</dt>
          <dd style={{ whiteSpace: 'pre-wrap' }}>{detail.description}</dd>
          {detail.resolutionNote === null ? null : (
            <>
              <dt>Resolution note</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{detail.resolutionNote}</dd>
              <dt>Resolved</dt>
              <dd>{dateOrDash(detail.resolvedAt)}</dd>
            </>
          )}
        </dl>
      </section>

      <section className="card">
        <h2 className={styles.cardTitle}>Order</h2>
        {order === null ? (
          <p className="muted">No order is linked to this ticket.</p>
        ) : (
          <dl className="kv">
            <dt>Listing</dt>
            <dd>{order.listing.title ?? order.listing.id}</dd>
            <dt>Method</dt>
            <dd>{order.method === 'secure_pay' ? 'Secure Pay' : 'Meet in person'}</dd>
            <dt>Status</dt>
            <dd>{order.status.replaceAll('_', ' ')}</dd>
            <dt>Price</dt>
            <dd>
              {formatPaise(order.pricePaise)}
              {order.buyerFeePaise > 0
                ? ` + fee ${formatPaise(order.buyerFeePaise)} = ${formatPaise(order.totalPaise)}`
                : ''}
            </dd>
            <dt>Buyer</dt>
            <dd>
              <UserLink user={detail.buyer} />
            </dd>
            <dt>Seller</dt>
            <dd>
              <UserLink user={detail.seller} />
            </dd>
            <dt>Chat messages</dt>
            <dd>{detail.messagesCount}</dd>
            <dt>Created</dt>
            <dd>{formatDateTime(order.createdAt)}</dd>
            <dt>Paid</dt>
            <dd>{dateOrDash(order.paidAt)}</dd>
            <dt>Handed over</dt>
            <dd>{dateOrDash(order.handedOverAt)}</dd>
            <dt>Completed</dt>
            <dd>{dateOrDash(order.completedAt)}</dd>
            <dt>Cancelled</dt>
            <dd>{dateOrDash(order.cancelledAt)}</dd>
            <dt>Refund</dt>
            <dd>
              {order.refundStatus === null
                ? '—'
                : `${order.refundStatus} (${dateOrDash(order.refundedAt)})`}
            </dd>
          </dl>
        )}
      </section>

      <section className="card">
        <h2 className={styles.cardTitle}>Payment events</h2>
        {detail.paymentEvents.length === 0 ? (
          <p className="muted">No payment events.</p>
        ) : (
          <DataTable<PaymentEvent>
            rows={detail.paymentEvents}
            rowKey={(row) => row.id}
            columns={[
              { key: 'at', header: 'Time', render: (row) => formatDateTime(row.createdAt) },
              { key: 'kind', header: 'Event', render: (row) => row.kind.replaceAll('_', ' ') },
              { key: 'status', header: 'Status', render: (row) => row.status ?? '—' },
              {
                key: 'amount',
                header: 'Amount',
                render: (row) => (row.amountPaise === null ? '—' : formatPaise(row.amountPaise)),
              },
              { key: 'error', header: 'Error', render: (row) => row.errorCode ?? '—' },
            ]}
          />
        )}
      </section>

      <section className="card">
        <h2 className={styles.cardTitle}>Resolve</h2>
        {actions.length === 0 ? (
          <p className="muted">This ticket cannot be resolved now.</p>
        ) : (
          <div className="row">
            {actions.map((action) => (
              <button
                key={action.outcome}
                type="button"
                className={action.danger ? 'btn btn-danger' : 'btn btn-primary'}
                disabled={resolve.isPending}
                onClick={() => {
                  setPending(action);
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pending !== null}
        title={pending === null ? '' : `${pending.label}?`}
        description={`${pending?.effect ?? ''} Add a note for the record (max ${String(MAX_RESOLUTION_NOTE_LENGTH)} characters). This cannot be undone.`}
        confirmLabel={pending?.label ?? 'Confirm'}
        danger={pending?.danger ?? false}
        requireReason
        onConfirm={async (reason) => {
          if (pending === null) return;
          // A failure stays in the dialog (it shows the error); success closes it.
          await resolve.mutateAsync({ outcome: pending.outcome, note: (reason ?? '').trim() });
        }}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}
