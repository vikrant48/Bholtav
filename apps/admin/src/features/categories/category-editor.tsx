'use client';

import { adminCategoriesUpdate } from '@bholtav/api-client';
import {
  AdminErrorCode,
  ATTRIBUTE_TYPES,
  updateCategorySchema,
  type AdminCategory,
  type AttributeType,
  type CategoryLockedChange,
} from '@bholtav/validation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, ConfirmDialog, ErrorBanner, Field } from '@/components/ui';
import { ApiError, adminClient, unwrap } from '@/lib/api';
import styles from '@/features/settings/ops.module.css';
import {
  ATTRIBUTE_TYPE_LABELS,
  buildAttributeSchema,
  describeLockedChange,
  emptyField,
  fieldToDraft,
  localizedDraft,
  lockedChanges,
  lockedChangesFromDetails,
  toLocalized,
  type FieldDraft,
  type LocalizedDraft,
} from './category-draft';
import { FieldEditor, LocalizedInputs } from './field-editor';

export const CATEGORIES_KEY = ['admin', 'categories'] as const;

interface CategoryEditorProps {
  readonly category: AdminCategory;
  /** The parent of a sub-category (its fields are inherited), null for a top-level category. */
  readonly parent: AdminCategory | null;
}

type SaveBody = ReturnType<typeof updateCategorySchema.parse>;

/**
 * Edits one category: labels, icon, order, open/closed and its own fields. Locked parts (slug,
 * parent, field keys and types, saved option values) are read-only; the edit is checked with the
 * shared schemas (`updateCategorySchema`, `checkCategoryChange`) before it is sent.
 */
export function CategoryEditor({ category, parent }: CategoryEditorProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState<LocalizedDraft>(() => localizedDraft(category.name));
  const [icon, setIcon] = useState(category.icon ?? '');
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder));
  const [isActive, setIsActive] = useState(category.isActive);
  const [fields, setFields] = useState<FieldDraft[]>(() =>
    category.attributeSchema.map(fieldToDraft),
  );
  const [newType, setNewType] = useState<AttributeType>('select');
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [locked, setLocked] = useState<readonly CategoryLockedChange[]>([]);
  const [confirming, setConfirming] = useState<SaveBody | null>(null);

  const save = useMutation({
    mutationFn: async (body: SaveBody) =>
      unwrap(await adminCategoriesUpdate({ client: adminClient, path: { id: category.id }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY }),
  });

  const apiLocked =
    save.error instanceof ApiError && save.error.code === AdminErrorCode.CategoryLockedChange
      ? lockedChangesFromDetails(save.error.details)
      : [];

  const review = () => {
    const built = buildAttributeSchema(fields);
    if (!built.ok) {
      setProblems(built.problems);
      setLocked([]);
      return;
    }
    const changes = lockedChanges(category, built.schema);
    setLocked(changes);
    if (changes.length > 0) {
      setProblems([]);
      return;
    }
    const order = sortOrder.trim();
    const parsed = updateCategorySchema.safeParse({
      name: toLocalized(name) ?? { en: '' },
      icon: icon.trim() === '' ? null : icon.trim(),
      sortOrder: /^\d+$/.test(order) ? Number(order) : Number.NaN,
      isActive,
      attributeSchema: built.schema,
    });
    if (!parsed.success) {
      setProblems(
        parsed.error.issues.map(
          (issue) => `${issue.path.map(String).join('.') || 'Category'}: ${issue.message}`,
        ),
      );
      return;
    }
    setProblems([]);
    setConfirming(parsed.data);
  };

  const moveField = (index: number, direction: -1 | 1) => {
    setFields((current) => {
      const next = [...current];
      const target = index + direction;
      const moving = next[index];
      const other = next[target];
      if (moving === undefined || other === undefined) return current;
      next[index] = other;
      next[target] = moving;
      return next;
    });
  };

  return (
    <div className="stack">
      <section className="card">
        <h2 className={styles.cardTitle}>
          {category.name.en}{' '}
          <Badge tone={category.isActive ? 'good' : 'neutral'}>
            {category.isActive ? 'Open' : 'Closed'}
          </Badge>
        </h2>
        <div className="stack">
          <div className="row">
            <Field label="Slug (locked)">
              <input className="input" value={category.slug} readOnly />
            </Field>
            <Field label="Parent (locked)">
              <input className="input" value={parent?.name.en ?? 'None (top level)'} readOnly />
            </Field>
            <Field label="Icon">
              <input
                className="input"
                value={icon}
                maxLength={64}
                onChange={(event) => {
                  setIcon(event.target.value);
                }}
              />
            </Field>
            <Field label="Order">
              <input
                className="input"
                inputMode="numeric"
                size={6}
                value={sortOrder}
                onChange={(event) => {
                  setSortOrder(event.target.value);
                }}
              />
            </Field>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => {
                  setIsActive(event.target.checked);
                }}
              />
              Open (sellers can post, buyers can browse)
            </label>
          </div>
          <LocalizedInputs label="Name" value={name} onChange={setName} />
        </div>
      </section>

      {parent === null || parent.attributeSchema.length === 0 ? null : (
        <section className="card">
          <h2 className={styles.cardTitle}>Inherited from {parent.name.en}</h2>
          <p className="muted">
            Edit these on the parent. A field here with the same key replaces the parent&apos;s.
          </p>
          <ul>
            {parent.attributeSchema.map((field) => (
              <li key={field.key}>
                <code>{field.key}</code> · {field.label.en} · {ATTRIBUTE_TYPE_LABELS[field.type]}
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className={styles.cardTitle}>Fields</h2>
      {fields.length === 0 ? <p className="muted">No fields of its own.</p> : null}
      {fields.map((field, index) => (
        <FieldEditor
          key={field.isNew ? `new-${String(index)}` : field.key}
          field={field}
          index={index}
          count={fields.length}
          onChange={(next) => {
            setFields((current) => current.map((item, i) => (i === index ? next : item)));
          }}
          onMove={(direction) => {
            moveField(index, direction);
          }}
          onRemove={() => {
            setFields((current) => current.filter((_, i) => i !== index));
          }}
        />
      ))}
      <div className="row">
        <Field label="New field type">
          <select
            className="input"
            value={newType}
            onChange={(event) => {
              setNewType(event.target.value as AttributeType);
            }}
          >
            {ATTRIBUTE_TYPES.map((type) => (
              <option key={type} value={type}>
                {ATTRIBUTE_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setFields((current) => [...current, emptyField(newType)]);
          }}
        >
          Add field
        </button>
      </div>

      {problems.length > 0 ? (
        <ul className={styles.problems}>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {[...locked, ...apiLocked].length > 0 ? (
        <div className="card">
          <strong>Locked parts cannot change:</strong>
          <ul className={styles.problems}>
            {[...locked, ...apiLocked].map((change) => (
              <li key={`${change.kind}-${change.key ?? ''}-${change.value ?? ''}`}>
                {describeLockedChange(change)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {save.error === null ? null : <ErrorBanner error={save.error} />}
      {save.isSuccess ? <p className="muted">Saved.</p> : null}

      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={save.isPending}
          onClick={review}
        >
          Save category
        </button>
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={`Save ${category.name.en}?`}
        description={
          confirming !== null && confirming.isActive === false && category.isActive
            ? 'The category will be closed: sellers cannot post in it and buyers no longer see it. Listings stay.'
            : 'The change applies to the apps within minutes (category cache is cleared).'
        }
        confirmLabel="Save"
        danger={confirming?.isActive === false && category.isActive}
        onConfirm={async () => {
          if (confirming === null) return;
          // A failure stays in the dialog (it shows the error) and below the form.
          await save.mutateAsync(confirming);
        }}
        onClose={() => {
          setConfirming(null);
        }}
      />
    </div>
  );
}
