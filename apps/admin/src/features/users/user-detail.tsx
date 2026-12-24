'use client';

import {
  adminReviewsHide,
  adminUsersBan,
  adminUsersGet,
  adminUsersSuspend,
  adminUsersUnban,
  adminUsersUnsuspend,
  reviewsListReceived,
} from '@bholtav/api-client';
import {
  type AdminUserDetail,
  type AuditLogEntry,
  isStaffRole,
  isValidSuspensionEnd,
  MAX_SUSPENSION_DAYS,
} from '@bholtav/validation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import {
  Badge,
  ConfirmDialog,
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
import { adminSession } from '@/lib/session';
import { statusTone } from '../moderation/labels';
import { USERS_KEY } from './users-page';

type Sanction = 'suspend' | 'unsuspend' | 'ban' | 'unban';

const SANCTION_TEXT: Readonly<
  Record<Sanction, { title: string; description: string; label: string; danger: boolean }>
> = {
  suspend: {
    title: 'Suspend this account?',
    description:
      'The user is signed out and cannot sign in until the end date (or until you lift it). Their listings leave search.',
    label: 'Suspend',
    danger: true,
  },
  unsuspend: {
    title: 'Lift the suspension?',
    description: 'The user can sign in again and their active listings return to search.',
    label: 'Lift suspension',
    danger: false,
  },
  ban: {
    title: 'Ban this account permanently?',
    description:
      'All sessions end, active, reserved and pending listings are removed, open negotiations close and reservations are cancelled. Refused while the user has an open order.',
    label: 'Ban',
    danger: true,
  },
  unban: {
    title: 'Unban this account?',
    description: 'The account becomes active again. Removed listings stay removed.',
    label: 'Unban',
    danger: false,
  },
};

/** `datetime-local` value → ISO time, or null when it is not a valid suspension end now. */
export function suspensionEnd(local: string, now: Date): string | null {
  if (local === '') return null;
  const date = new Date(local);
  return isValidSuspensionEnd(date, now) ? date.toISOString() : null;
}

function SanctionDialog({
  user,
  sanction,
  onClose,
}: {
  user: AdminUserDetail;
  sanction: Sanction | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [untilLocal, setUntilLocal] = useState('');
  const [until, setUntil] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (input: { sanction: Sanction; reason: string }): Promise<void> => {
      const path = { id: user.id };
      const { reason } = input;
      if (input.sanction === 'suspend') {
        unwrap(
          await adminUsersSuspend({
            client: adminClient,
            path,
            body: { reason, ...(until === null ? {} : { until }) },
          }),
        );
      } else if (input.sanction === 'unsuspend') {
        unwrap(await adminUsersUnsuspend({ client: adminClient, path }));
      } else if (input.sanction === 'ban') {
        unwrap(await adminUsersBan({ client: adminClient, path, body: { reason } }));
      } else {
        unwrap(await adminUsersUnban({ client: adminClient, path, body: { reason } }));
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: USERS_KEY });
    },
  });

  if (sanction === null) return null;
  const text = SANCTION_TEXT[sanction];
  const untilInvalid = sanction === 'suspend' && untilLocal !== '' && until === null;
  return (
    <ConfirmDialog
      open
      title={text.title}
      description={text.description}
      confirmLabel={text.label}
      danger={text.danger}
      requireReason={sanction !== 'unsuspend'}
      confirmDisabled={untilInvalid}
      onClose={() => {
        setUntilLocal('');
        setUntil(null);
        onClose();
      }}
      onConfirm={async (reason) => {
        await mutation.mutateAsync({ sanction, reason: reason ?? '' });
      }}
    >
      {sanction === 'suspend' ? (
        <Field
          label="Suspended until (optional)"
          hint={`Empty: until a moderator lifts it. At most ${String(MAX_SUSPENSION_DAYS)} days.`}
          error={
            untilInvalid ? `Pick a time in the next ${String(MAX_SUSPENSION_DAYS)} days.` : null
          }
        >
          <input
            className="input"
            type="datetime-local"
            value={untilLocal}
            onChange={(event) => {
              setUntilLocal(event.target.value);
              setUntil(suspensionEnd(event.target.value, new Date()));
            }}
          />
        </Field>
      ) : null}
    </ConfirmDialog>
  );
}

function ReviewsSection({ userId }: { userId: string }) {
  const canHide = useCan('reviews');
  const queryClient = useQueryClient();
  const [hiding, setHiding] = useState<string | null>(null);
  const key = [...USERS_KEY, userId, 'reviews'] as const;
  const query = useInfiniteQuery({
    queryKey: key,
    // The public list (visible reviews), read without the admin token.
    queryFn: async ({ pageParam }) =>
      unwrap(
        await reviewsListReceived({
          client: adminSession.publicClient,
          path: { id: userId },
          query: { cursor: pageParam },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const hide = useMutation({
    mutationFn: async (input: { id: string; reason: string }): Promise<void> => {
      unwrap(
        await adminReviewsHide({
          client: adminClient,
          path: { id: input.id },
          body: { reason: input.reason },
        }),
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section className="card stack">
      <h2>Reviews received</h2>
      <ErrorBanner error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState text="No visible reviews." />
      ) : (
        <ul className="stack" style={{ paddingLeft: '1rem', margin: 0 }}>
          {rows.map((review) => (
            <li key={review.id}>
              <div className="row">
                <strong>{'★'.repeat(review.rating)}</strong>
                <span className="muted">
                  from{' '}
                  <Link href={`/users/${review.reviewer.id}`}>
                    {review.reviewer.displayName ?? 'No name'}
                  </Link>{' '}
                  ({review.reviewerRole}) · {formatDateTime(review.createdAt)}
                </span>
                {canHide ? (
                  <button
                    type="button"
                    className="btn btn-small btn-danger"
                    onClick={() => {
                      setHiding(review.id);
                    }}
                  >
                    Hide
                  </button>
                ) : null}
              </div>
              {review.comment === null ? null : <p>{review.comment}</p>}
            </li>
          ))}
        </ul>
      )}
      <LoadMoreButton
        hasMore={query.hasNextPage}
        loading={query.isFetchingNextPage}
        onClick={() => {
          void query.fetchNextPage();
        }}
      />
      <ConfirmDialog
        open={hiding !== null}
        title="Hide this review?"
        description="The review disappears from the profile and no longer counts for the Trust Score."
        confirmLabel="Hide review"
        danger
        requireReason
        onClose={() => {
          setHiding(null);
        }}
        onConfirm={async (reason) => {
          if (hiding !== null) await hide.mutateAsync({ id: hiding, reason: reason ?? '' });
        }}
      />
    </section>
  );
}

function AuditTable({ entries }: { entries: readonly AuditLogEntry[] }) {
  if (entries.length === 0) return <EmptyState text="No audit entries." />;
  return (
    <DataTable<AuditLogEntry>
      caption="Recent audit entries"
      rows={entries}
      rowKey={(row) => row.id}
      columns={[
        { key: 'time', header: 'Time', render: (row) => formatDateTime(row.createdAt) },
        {
          key: 'action',
          header: 'Action',
          render: (row) => <span className="code">{row.action}</span>,
        },
        {
          key: 'actor',
          header: 'By',
          render: (row) =>
            row.actorUserId === null ? (
              humanize(row.actorType)
            ) : (
              <Link href={`/users/${row.actorUserId}`}>{humanize(row.actorType)}</Link>
            ),
        },
        {
          key: 'details',
          header: 'Details',
          render: (row) =>
            Object.keys(row.metadata).length === 0 ? (
              '–'
            ) : (
              <span className="code">{JSON.stringify(row.metadata)}</span>
            ),
        },
      ]}
    />
  );
}

function UserView({ user }: { user: AdminUserDetail }) {
  const canSuspend = useCan('suspend');
  const canBan = useCan('ban');
  const [sanction, setSanction] = useState<Sanction | null>(null);
  const staff = isStaffRole(user.role);
  const counts = user.counts;

  const actions: Sanction[] = [];
  if (!staff) {
    if (canSuspend && user.status === 'active') actions.push('suspend');
    if (canSuspend && user.status === 'suspended') actions.push('unsuspend');
    if (canBan && (user.status === 'active' || user.status === 'suspended')) actions.push('ban');
    if (canBan && user.status === 'banned') actions.push('unban');
  }

  return (
    <div className="stack">
      <PageHeader
        title={user.displayName ?? 'No name'}
        description={`User ${user.id}`}
        actions={
          <div className="row">
            {actions.map((value) => (
              <button
                key={value}
                type="button"
                className={SANCTION_TEXT[value].danger ? 'btn btn-danger' : 'btn'}
                onClick={() => {
                  setSanction(value);
                }}
              >
                {SANCTION_TEXT[value].label}
              </button>
            ))}
          </div>
        }
      />
      {staff ? (
        <div className="banner banner-warn" role="note">
          This is a staff account ({user.role}). Staff must be demoted on the Staff page before they
          can be suspended or banned.
        </div>
      ) : null}
      <div className="grid-2">
        <section className="card">
          <h2>Account</h2>
          <dl className="kv">
            <dt>Status</dt>
            <dd>
              <Badge tone={statusTone(user.status)}>{humanize(user.status)}</Badge>
            </dd>
            {user.status === 'suspended' ? (
              <>
                <dt>Suspended</dt>
                <dd>
                  {user.suspendedAt === null ? '–' : formatDateTime(user.suspendedAt)}
                  {user.suspendedUntil === null
                    ? ' (until lifted)'
                    : ` until ${formatDateTime(user.suspendedUntil)}`}
                </dd>
                <dt>Reason</dt>
                <dd>{user.suspensionReason ?? '–'}</dd>
              </>
            ) : null}
            {user.status === 'banned' ? (
              <>
                <dt>Banned</dt>
                <dd>{user.bannedAt === null ? '–' : formatDateTime(user.bannedAt)}</dd>
                <dt>Reason</dt>
                <dd>{user.banReason ?? '–'}</dd>
              </>
            ) : null}
            <dt>Role</dt>
            <dd>{humanize(user.role)}</dd>
            <dt>Email</dt>
            <dd>
              {user.email ?? '–'}{' '}
              {user.email === null ? null : user.emailVerified ? (
                <Badge tone="good">verified</Badge>
              ) : (
                <Badge tone="neutral">not verified</Badge>
              )}
            </dd>
            <dt>Phone</dt>
            <dd>
              {user.phoneMasked ?? '–'}{' '}
              {user.phoneVerified ? <Badge tone="good">verified</Badge> : null}
            </dd>
            <dt>Joined</dt>
            <dd>{formatDateTime(user.createdAt)}</dd>
            <dt>Secure Pay KYC</dt>
            <dd>{user.payoutStatus === null ? 'None' : humanize(user.payoutStatus)}</dd>
          </dl>
        </section>
        <section className="card">
          <h2>Trust</h2>
          {user.trust === null ? (
            <p className="muted">No Trust Score computed yet.</p>
          ) : (
            <dl className="kv">
              <dt>Score</dt>
              <dd>{user.trust.score === null ? 'New' : user.trust.score}</dd>
              <dt>Rating</dt>
              <dd>
                {user.trust.ratingAvg === null
                  ? 'No reviews'
                  : `${user.trust.ratingAvg.toFixed(1)} from ${String(user.trust.ratingCount)}`}
              </dd>
              <dt>Completed sales</dt>
              <dd>{user.trust.completedSales}</dd>
              <dt>Badges</dt>
              <dd>
                {user.trust.badges.length === 0 ? '–' : user.trust.badges.map(humanize).join(', ')}
              </dd>
            </dl>
          )}
          <h3 style={{ marginTop: '1rem' }}>Activity</h3>
          <dl className="kv">
            <dt>Listings</dt>
            <dd>
              {Object.entries(counts.listings).length === 0
                ? 'None'
                : Object.entries(counts.listings)
                    .map(([status, count]) => `${humanize(status)} ${String(count)}`)
                    .join(', ')}
            </dd>
            <dt>Orders</dt>
            <dd>
              {counts.ordersAsBuyer} as buyer, {counts.ordersAsSeller} as seller (
              {counts.openOrders} open)
            </dd>
            <dt>Reports against</dt>
            <dd>
              {counts.reportsAgainstOpen} open, {counts.reportsAgainstUpheld} upheld
            </dd>
            <dt>Blocks</dt>
            <dd>
              Blocked by {counts.blockedBy}, blocking {counts.blocking}
            </dd>
          </dl>
        </section>
      </div>
      <ReviewsSection userId={user.id} />
      <section className="stack">
        <h2>Recent audit entries</h2>
        <AuditTable entries={user.recentAudit} />
      </section>
      <SanctionDialog
        user={user}
        sanction={sanction}
        onClose={() => {
          setSanction(null);
        }}
      />
    </div>
  );
}

export function UserDetail() {
  const allowed = useCan('users');
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: [...USERS_KEY, id],
    queryFn: async (): Promise<AdminUserDetail> =>
      unwrap(await adminUsersGet({ client: adminClient, path: { id } })),
    enabled: allowed,
  });
  if (!allowed) return <NoAccess />;
  return (
    <div className="stack">
      <Link href="/users">← Users</Link>
      <ErrorBanner error={query.error} />
      {query.data === undefined ? (
        query.isPending ? (
          <Loading />
        ) : null
      ) : (
        <UserView user={query.data} />
      )}
    </div>
  );
}
