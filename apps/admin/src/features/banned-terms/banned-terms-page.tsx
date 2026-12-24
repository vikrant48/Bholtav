'use client';

import {
  adminBannedTermsCreate,
  adminBannedTermsList,
  adminBannedTermsUpdate,
} from '@bholtav/api-client';
import {
  BANNED_TERM_CATEGORIES,
  BANNED_TERM_SEVERITIES,
  createBannedTermSchema,
  MAX_BANNED_TERM_LENGTH,
  type AdminBannedTerm,
  type BannedTermCategory,
  type BannedTermSeverity,
  type UpdateBannedTermRequest,
} from '@bholtav/validation';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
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

const TERMS_KEY = ['admin', 'banned-terms'] as const;

const SEVERITY_LABELS: Readonly<Record<BannedTermSeverity, string>> = {
  block: 'Reject automatically',
  review: 'Send to review',
};

/** The banned words checked in listings (English, Hindi, Hinglish), admin only. */
export function BannedTermsPage() {
  const canView = useCan('banned_terms');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');

  const terms = useInfiniteQuery({
    queryKey: [...TERMS_KEY, q],
    queryFn: async ({ pageParam }) =>
      unwrap(
        await adminBannedTermsList({
          client: adminClient,
          query: {
            ...(q === '' ? {} : { q }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: canView,
  });

  const update = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: UpdateBannedTermRequest }) =>
      unwrap(await adminBannedTermsUpdate({ client: adminClient, path: { id }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TERMS_KEY }),
  });

  if (!canView) return <NoAccess />;

  const rows: AdminBannedTerm[] = terms.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="stack">
      <PageHeader
        title="Banned terms"
        description="Words checked in listing titles and descriptions. Terms are never deleted: deactivate them instead."
      />
      <AddTermForm />
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(search.trim());
        }}
      >
        <input
          className="input"
          type="search"
          placeholder="Search terms"
          maxLength={100}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <button type="submit" className="btn">
          Search
        </button>
      </form>
      {terms.error === null ? null : <ErrorBanner error={terms.error} />}
      {update.error === null ? null : <ErrorBanner error={update.error} />}
      {terms.isSuccess && rows.length === 0 ? (
        <EmptyState text="No banned terms found." />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'term',
              header: 'Term',
              render: (row) => (
                <>
                  {row.term}
                  {row.normalized === row.term ? null : (
                    <div className="muted">matches “{row.normalized}”</div>
                  )}
                </>
              ),
            },
            {
              key: 'severity',
              header: 'Severity',
              render: (row) => (
                <select
                  className="input"
                  aria-label={`Severity of ${row.term}`}
                  value={row.severity}
                  disabled={update.isPending}
                  onChange={(event) => {
                    update.mutate({
                      id: row.id,
                      body: { severity: event.target.value as BannedTermSeverity },
                    });
                  }}
                >
                  {BANNED_TERM_SEVERITIES.map((value) => (
                    <option key={value} value={value}>
                      {SEVERITY_LABELS[value]}
                    </option>
                  ))}
                </select>
              ),
            },
            {
              key: 'category',
              header: 'Category',
              render: (row) => (
                <select
                  className="input"
                  aria-label={`Category of ${row.term}`}
                  value={row.category}
                  disabled={update.isPending}
                  onChange={(event) => {
                    update.mutate({
                      id: row.id,
                      body: { category: event.target.value as BannedTermCategory },
                    });
                  }}
                >
                  {BANNED_TERM_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {value.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              ),
            },
            {
              key: 'active',
              header: 'Status',
              render: (row) => (
                <Badge tone={row.active ? 'good' : 'neutral'}>
                  {row.active ? 'Active' : 'Inactive'}
                </Badge>
              ),
            },
            { key: 'updated', header: 'Updated', render: (row) => formatDateTime(row.updatedAt) },
            {
              key: 'toggle',
              header: '',
              render: (row) => (
                <button
                  type="button"
                  className="btn"
                  disabled={update.isPending}
                  onClick={() => {
                    update.mutate({ id: row.id, body: { active: !row.active } });
                  }}
                >
                  {row.active ? 'Deactivate' : 'Activate'}
                </button>
              ),
            },
          ]}
        />
      )}
      <LoadMoreButton
        hasMore={terms.hasNextPage}
        loading={terms.isFetchingNextPage}
        onClick={() => {
          void terms.fetchNextPage();
        }}
      />
    </div>
  );
}

function AddTermForm() {
  const queryClient = useQueryClient();
  const [term, setTerm] = useState('');
  const [severity, setSeverity] = useState<BannedTermSeverity>('review');
  const [category, setCategory] = useState<BannedTermCategory>(BANNED_TERM_CATEGORIES[0]);
  const [invalid, setInvalid] = useState<string | undefined>(undefined);

  const create = useMutation({
    mutationFn: async () => {
      const parsed = createBannedTermSchema.safeParse({ term, severity, category });
      if (!parsed.success) {
        throw new Error(`The term must be 1–${String(MAX_BANNED_TERM_LENGTH)} characters.`);
      }
      return unwrap(await adminBannedTermsCreate({ client: adminClient, body: parsed.data }));
    },
    onSuccess: async () => {
      setTerm('');
      await queryClient.invalidateQueries({ queryKey: TERMS_KEY });
    },
  });

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = createBannedTermSchema.safeParse({ term, severity, category });
        if (!parsed.success) {
          setInvalid(`Enter 1–${String(MAX_BANNED_TERM_LENGTH)} characters.`);
          return;
        }
        setInvalid(undefined);
        create.mutate();
      }}
    >
      <h2 className={styles.cardTitle}>Add a term</h2>
      {create.error === null ? null : <ErrorBanner error={create.error} />}
      <div className="row">
        <Field label="Term" error={invalid}>
          <input
            className="input"
            value={term}
            maxLength={MAX_BANNED_TERM_LENGTH}
            onChange={(event) => {
              setTerm(event.target.value);
            }}
          />
        </Field>
        <Field label="Severity">
          <select
            className="input"
            value={severity}
            onChange={(event) => {
              setSeverity(event.target.value as BannedTermSeverity);
            }}
          >
            {BANNED_TERM_SEVERITIES.map((value) => (
              <option key={value} value={value}>
                {SEVERITY_LABELS[value]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Category">
          <select
            className="input"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value as BannedTermCategory);
            }}
          >
            {BANNED_TERM_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {value.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-primary" disabled={create.isPending}>
          Add
        </button>
      </div>
    </form>
  );
}
