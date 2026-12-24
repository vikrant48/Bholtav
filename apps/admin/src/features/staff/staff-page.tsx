'use client';

import { adminStaffList, adminStaffResetMfa, adminStaffSetRole } from '@bholtav/api-client';
import { USER_ROLES, type UserRole } from '@bholtav/shared-types';
import { canChangeRole, type StaffMember } from '@bholtav/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { z } from 'zod';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  ErrorBanner,
  Field,
  NoAccess,
  PageHeader,
} from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useAdminMe, useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import styles from '@/features/settings/ops.module.css';
import { resetMfaBlocked, ROLE_LABELS, roleChoices } from './staff-rules';

const STAFF_KEY = ['admin', 'staff'] as const;

type PendingAction =
  | {
      readonly kind: 'role';
      readonly userId: string;
      readonly name: string;
      readonly role: UserRole;
    }
  | { readonly kind: 'mfa'; readonly userId: string; readonly name: string };

const memberName = (member: { id: string; displayName: string | null; email: string | null }) =>
  member.displayName ?? member.email ?? member.id;

/** Moderators and admins: roles and 2FA resets (admin only). */
export function StaffPage() {
  const canView = useCan('staff');
  const { me } = useAdminMe();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingAction | null>(null);

  const staff = useQuery({
    queryKey: STAFF_KEY,
    queryFn: async () => unwrap(await adminStaffList({ client: adminClient })),
    enabled: canView,
  });

  const action = useMutation({
    mutationFn: async (input: PendingAction) => {
      if (input.kind === 'role') {
        unwrap(
          await adminStaffSetRole({
            client: adminClient,
            path: { userId: input.userId },
            body: { role: input.role },
          }),
        );
        return;
      }
      unwrap(await adminStaffResetMfa({ client: adminClient, path: { userId: input.userId } }));
    },
    onSuccess: async () => {
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: STAFF_KEY });
    },
  });

  if (!canView || me === null) return <NoAccess />;

  const members: StaffMember[] = staff.data?.items ?? [];
  const adminCount = members.filter((member) => member.role === 'admin').length;

  return (
    <div className="stack">
      <PageHeader
        title="Staff"
        description="Moderators and admins. A role change or 2FA reset signs that person out of the admin panel."
      />
      {staff.error === null ? null : <ErrorBanner error={staff.error} />}
      <DataTable
        rows={members}
        rowKey={(row) => row.id}
        columns={[
          {
            key: 'name',
            header: 'Name',
            render: (row) => (
              <>
                <Link href={`/users/${row.id}`}>{memberName(row)}</Link>
                {row.id === me.id ? <span className="muted"> (you)</span> : null}
                {row.email === null ? null : <div className="muted">{row.email}</div>}
              </>
            ),
          },
          {
            key: 'role',
            header: 'Role',
            render: (row) => (
              <select
                className="input"
                aria-label={`Role of ${memberName(row)}`}
                value={row.role}
                disabled={action.isPending || row.id === me.id}
                onChange={(event) => {
                  setPending({
                    kind: 'role',
                    userId: row.id,
                    name: memberName(row),
                    role: event.target.value as UserRole,
                  });
                }}
              >
                {roleChoices(me.id, row, adminCount).map((choice) => (
                  <option
                    key={choice.role}
                    value={choice.role}
                    disabled={!choice.allowed}
                    title={choice.reason}
                  >
                    {ROLE_LABELS[choice.role]}
                  </option>
                ))}
              </select>
            ),
          },
          {
            key: 'mfa',
            header: '2FA',
            render: (row) => (
              <Badge tone={row.mfaEnabled ? 'good' : 'warn'}>
                {row.mfaEnabled ? 'Set up' : 'Not set up'}
              </Badge>
            ),
          },
          { key: 'since', header: 'Joined', render: (row) => formatDateTime(row.createdAt) },
          {
            key: 'reset',
            header: '',
            render: (row) => {
              const blocked = resetMfaBlocked(me.id, row);
              return (
                <button
                  type="button"
                  className="btn"
                  disabled={blocked !== null || !row.mfaEnabled || action.isPending}
                  title={blocked ?? undefined}
                  onClick={() => {
                    setPending({ kind: 'mfa', userId: row.id, name: memberName(row) });
                  }}
                >
                  Reset 2FA
                </button>
              );
            },
          },
        ]}
      />
      <PromoteForm
        actorId={me.id}
        disabled={action.isPending}
        onPromote={(userId, role) => {
          setPending({ kind: 'role', userId, name: userId, role });
        }}
      />
      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'mfa'
            ? `Reset 2FA of ${pending.name}?`
            : `Make ${pending?.name ?? ''} ${pending?.kind === 'role' ? ROLE_LABELS[pending.role] : ''}?`
        }
        description={
          pending?.kind === 'mfa'
            ? 'Their authenticator and recovery codes stop working and their admin sessions end. They set up 2FA again at the next sign-in.'
            : 'Their admin panel sessions end; they sign in again with the new role.'
        }
        confirmLabel={pending?.kind === 'mfa' ? 'Reset 2FA' : 'Change role'}
        danger
        onConfirm={async () => {
          if (pending === null) return;
          // A failure stays in the dialog (it shows the error); success closes it.
          await action.mutateAsync(pending);
        }}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}

const userIdSchema = z.uuid();

/** Give an existing user (by ID, from the Users page) a staff role. */
function PromoteForm(props: {
  readonly actorId: string;
  readonly disabled: boolean;
  readonly onPromote: (userId: string, role: UserRole) => void;
}) {
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<UserRole>('moderator');
  const [error, setError] = useState<string | undefined>(undefined);

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        const id = userId.trim();
        if (!userIdSchema.safeParse(id).success) {
          setError('Enter a user ID (find it on the Users page).');
          return;
        }
        const rule = canChangeRole({
          actorId: props.actorId,
          targetId: id,
          currentRole: 'user',
          newRole: role,
          adminCount: 0,
        });
        if (!rule.ok) {
          setError('You cannot change your own role.');
          return;
        }
        setError(undefined);
        props.onPromote(id, role);
      }}
    >
      <h2 className={styles.cardTitle}>Add a staff member</h2>
      <p className="muted">The person needs a Bhavbol account with an email and password.</p>
      <div className="row">
        <Field label="User ID" error={error}>
          <input
            className="input"
            value={userId}
            size={38}
            onChange={(event) => {
              setUserId(event.target.value);
            }}
          />
        </Field>
        <Field label="Role">
          <select
            className="input"
            value={role}
            onChange={(event) => {
              setRole(event.target.value as UserRole);
            }}
          >
            {USER_ROLES.filter((value) => value !== 'user').map((value) => (
              <option key={value} value={value}>
                {ROLE_LABELS[value]}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-primary" disabled={props.disabled}>
          Add
        </button>
      </div>
    </form>
  );
}
