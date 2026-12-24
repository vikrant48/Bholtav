'use client';

import {
  adminSettingsGet,
  adminSettingsUpdateMarketplace,
  adminSettingsUpdateModeration,
} from '@bholtav/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog, ErrorBanner, Field, Loading, NoAccess, PageHeader } from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import styles from './ops.module.css';
import {
  diffSettings,
  MARKETPLACE_GROUPS,
  MODERATION_GROUPS,
  parseMarketplaceDraft,
  parseModerationDraft,
  toDraft,
  type ParseResult,
  type SettingChange,
  type SettingGroup,
} from './settings-fields';

const SETTINGS_KEY = ['admin', 'settings'] as const;

/** Marketplace values (fees, bargaining, timings) and moderation thresholds (admin only). */
export function SettingsPage() {
  const canView = useCan('settings');
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async () => unwrap(await adminSettingsGet({ client: adminClient })),
    enabled: canView,
  });

  const saveMarketplace = useMutation({
    mutationFn: async (body: Parameters<typeof parseMarketplaceDraft>[0]) => {
      const parsed = parseMarketplaceDraft(body);
      if (!parsed.ok) throw new Error('Invalid marketplace settings');
      return unwrap(
        await adminSettingsUpdateMarketplace({ client: adminClient, body: parsed.value }),
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
  const saveModeration = useMutation({
    mutationFn: async (body: Parameters<typeof parseModerationDraft>[0]) => {
      const parsed = parseModerationDraft(body);
      if (!parsed.ok) throw new Error('Invalid moderation settings');
      return unwrap(
        await adminSettingsUpdateModeration({ client: adminClient, body: parsed.value }),
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });

  if (!canView) return <NoAccess />;
  if (settings.error !== null) return <ErrorBanner error={settings.error} />;
  if (settings.data === undefined) return <Loading />;

  const { marketplace, moderation } = settings.data;

  return (
    <div className="stack">
      <PageHeader
        title="Settings"
        description="Changes apply to the API and worker within a minute and are written to the audit log with their old and new values."
      />
      <SettingsForm
        key={`marketplace-${marketplace.updatedAt}`}
        title="Marketplace"
        updatedAt={marketplace.updatedAt}
        groups={MARKETPLACE_GROUPS}
        saved={marketplace}
        parse={parseMarketplaceDraft}
        saving={saveMarketplace.isPending}
        onSave={async (draft) => {
          await saveMarketplace.mutateAsync(draft);
        }}
      />
      <SettingsForm
        key={`moderation-${moderation.updatedAt}`}
        title="Moderation"
        updatedAt={moderation.updatedAt}
        groups={MODERATION_GROUPS}
        saved={moderation}
        parse={parseModerationDraft}
        saving={saveModeration.isPending}
        onSave={async (draft) => {
          await saveModeration.mutateAsync(draft);
        }}
      />
    </div>
  );
}

interface SettingsFormProps<K extends string> {
  readonly title: string;
  readonly updatedAt: string;
  readonly groups: readonly SettingGroup<K>[];
  readonly saved: Readonly<Record<K, number>>;
  readonly parse: (draft: Readonly<Record<K, string>>) => ParseResult<Readonly<Record<K, number>>>;
  readonly saving: boolean;
  readonly onSave: (draft: Readonly<Record<K, string>>) => Promise<void>;
}

/** One settings form: edit → "Review changes" (old → new) → confirm → save. */
function SettingsForm<K extends string>(props: SettingsFormProps<K>) {
  const { groups, saved, parse } = props;
  const [draft, setDraft] = useState<Record<K, string>>(() => toDraft(groups, saved));
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [changes, setChanges] = useState<SettingChange<K>[] | null>(null);

  const review = () => {
    const parsed = parse(draft);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      setChanges(null);
      return;
    }
    setErrors({});
    setChanges(diffSettings(groups, saved, parsed.value));
  };

  return (
    <section className="card">
      <h2 className={styles.cardTitle}>{props.title}</h2>
      <p className="muted">Last changed {formatDateTime(props.updatedAt)}</p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          review();
        }}
      >
        {groups.map((group) => (
          <fieldset key={group.title} className="stack" style={{ border: 'none', padding: 0 }}>
            <legend className={styles.cardTitle}>{group.title}</legend>
            <div className={styles.grid}>
              {group.fields.map((field) => (
                <Field
                  key={field.key}
                  label={`${field.label} (${field.unit})`}
                  error={errors[field.key]}
                >
                  <input
                    className="input"
                    inputMode="numeric"
                    name={field.key}
                    value={draft[field.key]}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDraft((current) => ({ ...current, [field.key]: value }));
                      setChanges(null);
                    }}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
        ))}
        {errors._form === undefined ? null : <p className={styles.problems}>{errors._form}</p>}
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={props.saving}>
            Review changes
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDraft(toDraft(groups, saved));
              setErrors({});
              setChanges(null);
            }}
          >
            Reset
          </button>
        </div>
      </form>
      {changes !== null && changes.length === 0 ? <p className="muted">Nothing changed.</p> : null}
      {changes !== null && changes.length > 0 ? <ChangesTable changes={changes} /> : null}
      <ConfirmDialog
        open={changes !== null && changes.length > 0}
        title={`Save ${String(changes?.length ?? 0)} ${props.title.toLowerCase()} change(s)?`}
        description={(changes ?? [])
          .map((change) => `${change.label}: ${String(change.from)} → ${String(change.to)}`)
          .join('; ')}
        confirmLabel="Save"
        onConfirm={async () => {
          // A failure stays in the dialog (it shows the error); success closes it.
          await props.onSave(draft);
        }}
        onClose={() => {
          setChanges(null);
        }}
      />
    </section>
  );
}

function ChangesTable<K extends string>({ changes }: { changes: readonly SettingChange<K>[] }) {
  return (
    <table className={styles.diff}>
      <caption className="muted" style={{ textAlign: 'left' }}>
        What changes
      </caption>
      <thead>
        <tr>
          <th>Setting</th>
          <th>Now</th>
          <th>New</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((change) => (
          <tr key={change.key}>
            <td>
              {change.label} <span className="muted">({change.unit})</span>
            </td>
            <td>{change.from}</td>
            <td>
              <strong>{change.to}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
