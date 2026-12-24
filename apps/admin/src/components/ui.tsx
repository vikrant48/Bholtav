'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '@/lib/errors';

/*
 * Small building blocks shared by every admin page. Styling lives in app/globals.css (plain class
 * names, colours from @bholtav/ui-tokens, light + dark).
 */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description === undefined ? null : <p className="muted">{description}</p>}
      </div>
      {actions === undefined ? null : <div className="page-header-actions">{actions}</div>}
    </header>
  );
}

export function LoadMoreButton({
  hasMore,
  loading,
  onClick,
}: {
  hasMore: boolean;
  loading: boolean;
  onClick: () => void;
}) {
  if (!hasMore) return null;
  return (
    <div className="load-more">
      <button type="button" className="btn" onClick={onClick} disabled={loading}>
        {loading ? 'Loading…' : 'Load more'}
      </button>
    </div>
  );
}

export function ErrorBanner({ error }: { error: unknown }) {
  if (error === null || error === undefined) return null;
  return (
    <div className="banner banner-bad" role="alert">
      {errorMessage(error)}
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <p className="empty">{text}</p>;
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | null | undefined;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint === undefined ? null : <span className="field-hint">{hint}</span>}
      {error === undefined || error === null ? null : (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export type BadgeTone = 'neutral' | 'good' | 'warn' | 'bad';

export function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption,
}: {
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** Accessible table caption (visually hidden). */
  caption?: string;
}) {
  return (
    <div className="table-wrap">
      <table className="table">
        {caption === undefined ? null : <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td key={column.key}>{column.render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A modal confirmation. With `requireReason` it asks for a reason (sent to the API and kept in the
 * audit log). `onConfirm` may be async: the dialog stays open and shows the error if it throws, and
 * closes when it succeeds. `children` adds more inputs (e.g. a date).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger = false,
  requireReason = false,
  reasonLabel = 'Reason (kept in the audit log)',
  confirmDisabled = false,
  children,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  /** Extra condition from `children` inputs. */
  confirmDisabled?: boolean;
  children?: ReactNode;
  onConfirm: (reason?: string) => Promise<void> | void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <ConfirmDialogBody
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      danger={danger}
      requireReason={requireReason}
      reasonLabel={reasonLabel}
      confirmDisabled={confirmDisabled}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      {children}
    </ConfirmDialogBody>
  );
}

/** Mounted only while open, so its state starts fresh every time. */
function ConfirmDialogBody({
  title,
  description,
  confirmLabel,
  danger,
  requireReason,
  reasonLabel,
  confirmDisabled,
  children,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string | undefined;
  confirmLabel: string;
  danger: boolean;
  requireReason: boolean;
  reasonLabel: string;
  confirmDisabled: boolean;
  children?: ReactNode;
  onConfirm: (reason?: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('textarea, input, select, button');
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const trimmed = reason.trim();
  const blocked = pending || confirmDisabled || (requireReason && trimmed.length === 0);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await onConfirm(requireReason ? trimmed : undefined);
      onClose();
    } catch (caught) {
      setError(caught);
      setPending(false);
    }
  }

  return (
    <div className="dialog-overlay">
      <div
        ref={panelRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId}>{title}</h2>
        {description === undefined ? null : <p className="muted">{description}</p>}
        {children}
        {requireReason ? (
          <Field label={reasonLabel}>
            <textarea
              className="input"
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </Field>
        ) : null}
        <ErrorBanner error={error} />
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            disabled={blocked}
            onClick={() => {
              void confirm();
            }}
          >
            {pending ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A spinner-free loading line (screen readers get a live region). */
export function Loading({ text = 'Loading…' }: { text?: string }) {
  return (
    <p className="muted" role="status">
      {text}
    </p>
  );
}

/** Shown by pages whose area the signed-in role cannot use. */
export function NoAccess() {
  return (
    <div className="card">
      <h1>No access</h1>
      <p className="muted">Your role cannot use this part of the admin panel.</p>
    </div>
  );
}
