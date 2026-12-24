'use client';

import { adminModerationGetCase, adminModerationResolveCase } from '@bholtav/api-client';
import {
  type ModerationAction,
  type ModerationCase,
  type ModeratorUser,
  type SellerModerationReason,
} from '@bholtav/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Loading,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime, formatPaise, humanize } from '@/lib/format';
import { OPEN_COUNTS_KEY } from '@/lib/open-counts';
import { CASES_KEY } from './cases-page';
import {
  ACTION_DESCRIPTIONS,
  ACTION_LABELS,
  actionsFor,
  CASE_KIND_LABELS,
  isDestructive,
  needsSellerReason,
  SELLER_REASON_LABELS,
  SELLER_REASONS,
  statusTone,
} from './labels';

function UserCard({ title, user }: { title: string; user: ModeratorUser }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <dl className="kv">
        <dt>Name</dt>
        <dd>
          <Link href={`/users/${user.id}`}>{user.displayName ?? 'No name'}</Link>
        </dd>
        <dt>Status</dt>
        <dd>
          <Badge tone={statusTone(user.status)}>{humanize(user.status)}</Badge>
        </dd>
        <dt>Joined</dt>
        <dd>{formatDateTime(user.createdAt)}</dd>
        <dt>Trust Score</dt>
        <dd>
          {user.trust === null
            ? 'Not computed'
            : user.trust.score === null
              ? 'New'
              : String(user.trust.score)}
        </dd>
        <dt>Upheld reports (180 days)</dt>
        <dd>{user.upheldReports}</dd>
      </dl>
    </section>
  );
}

function ResolveDialog({
  caseId,
  action,
  onClose,
}: {
  caseId: string;
  action: ModerationAction | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [sellerReason, setSellerReason] = useState<SellerModerationReason | ''>('');
  const [note, setNote] = useState('');
  const mutation = useMutation({
    mutationFn: async (input: { action: ModerationAction }): Promise<void> => {
      unwrap(
        await adminModerationResolveCase({
          client: adminClient,
          path: { id: caseId },
          body: {
            action: input.action,
            ...(sellerReason === '' ? {} : { sellerReason }),
            ...(note.trim() === '' ? {} : { note: note.trim() }),
          },
        }),
      );
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CASES_KEY }),
        queryClient.invalidateQueries({ queryKey: OPEN_COUNTS_KEY }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] }),
      ]);
    },
  });

  if (action === null) return null;
  const reasonNeeded = needsSellerReason(action);
  return (
    <ConfirmDialog
      open
      title={`${ACTION_LABELS[action]}?`}
      description={ACTION_DESCRIPTIONS[action]}
      confirmLabel={ACTION_LABELS[action]}
      danger={isDestructive(action)}
      confirmDisabled={reasonNeeded && sellerReason === ''}
      onClose={() => {
        setSellerReason('');
        setNote('');
        onClose();
      }}
      onConfirm={async () => {
        await mutation.mutateAsync({ action });
      }}
    >
      {reasonNeeded ? (
        <Field label="Reason the seller sees">
          <select
            className="input"
            value={sellerReason}
            onChange={(event) => {
              setSellerReason(event.target.value as SellerModerationReason | '');
            }}
          >
            <option value="">Choose a reason</option>
            {SELLER_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {SELLER_REASON_LABELS[reason]}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Internal note (optional, moderators only)">
        <textarea
          className="input"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </Field>
    </ConfirmDialog>
  );
}

function CaseView({ data }: { data: ModerationCase }) {
  const [action, setAction] = useState<ModerationAction | null>(null);
  const listing = data.listing;
  return (
    <div className="stack">
      <PageHeader
        title={CASE_KIND_LABELS[data.kind]}
        description={`Opened ${formatDateTime(data.openedAt)}`}
        actions={
          data.status === 'open' ? (
            <div className="row">
              {actionsFor(data.kind).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={isDestructive(value) ? 'btn btn-danger' : 'btn'}
                  onClick={() => {
                    setAction(value);
                  }}
                >
                  {ACTION_LABELS[value]}
                </button>
              ))}
            </div>
          ) : (
            <Badge tone={statusTone(data.resolution ?? data.status)}>
              {humanize(data.resolution ?? data.status)}
            </Badge>
          )
        }
      />
      {data.status === 'resolved' ? (
        <section className="card">
          <dl className="kv">
            <dt>Resolved</dt>
            <dd>{data.resolvedAt === null ? '–' : formatDateTime(data.resolvedAt)}</dd>
            <dt>By</dt>
            <dd>
              {data.resolvedBy === null ? (
                'System'
              ) : (
                <Link href={`/users/${data.resolvedBy}`}>{data.resolvedBy}</Link>
              )}
            </dd>
            <dt>Note</dt>
            <dd>{data.note ?? '–'}</dd>
          </dl>
        </section>
      ) : null}
      <section className="card">
        <h2>Why it is here</h2>
        {data.reasons.length === 0 ? (
          <p className="muted">Reports only.</p>
        ) : (
          <ul>
            {data.reasons.map((reason, index) => (
              <li key={`${reason.code}-${String(index)}`}>
                <strong>{humanize(reason.code)}</strong>
                {reason.detail === undefined ? null : (
                  <span className="muted code"> {reason.detail}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {listing === null ? null : (
        <section className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>{listing.title ?? 'Untitled listing'}</h2>
            <Badge tone={statusTone(listing.status)}>{humanize(listing.status)}</Badge>
          </div>
          <dl className="kv">
            <dt>Price</dt>
            <dd>{listing.pricePaise === null ? '–' : formatPaise(listing.pricePaise)}</dd>
            <dt>Area</dt>
            <dd>{listing.locality ?? '–'}</dd>
            <dt>Submitted</dt>
            <dd>{listing.submittedAt === null ? '–' : formatDateTime(listing.submittedAt)}</dd>
            <dt>Seller reason</dt>
            <dd>{listing.rejectionReason ?? '–'}</dd>
            <dt>Listing ID</dt>
            <dd className="code">{listing.id}</dd>
          </dl>
          <p style={{ whiteSpace: 'pre-wrap' }}>{listing.description ?? ''}</p>
          {Object.keys(listing.details).length === 0 ? null : (
            <dl className="kv">
              {Object.entries(listing.details).map(([key, value]) => (
                <div key={key} style={{ display: 'contents' }}>
                  <dt>{humanize(key)}</dt>
                  <dd>{Array.isArray(value) ? value.join(', ') : String(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="photos">
            {listing.photos.map((photo) => (
              <figure key={photo.id} className="photo" style={{ margin: 0 }}>
                {photo.url === null ? (
                  <div className="muted">No image</div>
                ) : (
                  // Plain <img>: moderators must see the exact image, not an optimized copy.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo.url}
                    alt="Listing photo"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                )}
                <figcaption className="muted" style={{ fontSize: '0.8rem' }}>
                  {photo.moderationStatus === null
                    ? 'Not checked'
                    : humanize(photo.moderationStatus)}
                  {photo.nsfwConfidence === null ? '' : ` · NSFW ${String(photo.nsfwConfidence)}%`}
                  {photo.labels.length === 0
                    ? ''
                    : ` · ${photo.labels.map((label) => `${label.name} ${String(Math.round(label.confidence))}%`).join(', ')}`}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      <div className="grid-2">
        {listing === null ? null : <UserCard title="Seller" user={listing.seller} />}
        {data.user === null ? null : <UserCard title="Reported user" user={data.user} />}
      </div>
      <section className="card">
        <h2>Reports ({data.reports.length})</h2>
        {data.reports.length === 0 ? (
          <EmptyState text="No reports on this case." />
        ) : (
          <ul className="stack" style={{ paddingLeft: '1rem' }}>
            {data.reports.map((report) => (
              <li key={report.id}>
                <div className="row">
                  <strong>{humanize(report.reason)}</strong>
                  <Badge tone={statusTone(report.status)}>{humanize(report.status)}</Badge>
                  <span className="muted">{formatDateTime(report.createdAt)}</span>
                  <Link href={`/users/${report.reporterId}`}>Reporter</Link>
                </div>
                {report.description === null ? null : <p>{report.description}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <ResolveDialog
        caseId={data.id}
        action={action}
        onClose={() => {
          setAction(null);
        }}
      />
    </div>
  );
}

export function CaseDetail() {
  const allowed = useCan('moderation');
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: [...CASES_KEY, 'detail', id],
    queryFn: async (): Promise<ModerationCase> =>
      unwrap(await adminModerationGetCase({ client: adminClient, path: { id } })),
    enabled: allowed,
  });
  if (!allowed) return <NoAccess />;
  return (
    <div className="stack">
      <Link href="/moderation">← Moderation queue</Link>
      <ErrorBanner error={query.error} />
      {query.data === undefined ? (
        query.isPending ? (
          <Loading />
        ) : null
      ) : (
        <CaseView data={query.data} />
      )}
    </div>
  );
}
