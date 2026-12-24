'use client';

import { adminCategoriesCreate, adminCategoriesList } from '@bholtav/api-client';
import {
  createCategorySchema,
  type AdminCategory,
  type AdminCategoryNode,
  type CreateCategoryRequest,
} from '@bholtav/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, EmptyState, ErrorBanner, Field, NoAccess, PageHeader } from '@/components/ui';
import { adminClient, unwrap } from '@/lib/api';
import { useCan } from '@/lib/auth';
import styles from '@/features/settings/ops.module.css';
import { toLocalized, type LocalizedDraft } from './category-draft';
import { CATEGORIES_KEY, CategoryEditor } from './category-editor';
import { LocalizedInputs } from './field-editor';

type Selection =
  | { readonly mode: 'none' }
  | { readonly mode: 'edit'; readonly id: string }
  | { readonly mode: 'create'; readonly parentId: string | null };

/** Finds a category and its parent in the tree. */
function findCategory(
  tree: readonly AdminCategoryNode[],
  id: string,
): { category: AdminCategory; parent: AdminCategory | null } | null {
  for (const node of tree) {
    if (node.id === id) return { category: node, parent: null };
    const child = node.children.find((item) => item.id === id);
    if (child !== undefined) return { category: child, parent: node };
  }
  return null;
}

/** The category tree with its field editor (admin only). Categories are closed, never deleted. */
export function CategoriesPage() {
  const canView = useCan('categories');
  const [selection, setSelection] = useState<Selection>({ mode: 'none' });

  const tree = useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: async () => unwrap(await adminCategoriesList({ client: adminClient })),
    enabled: canView,
  });

  if (!canView) return <NoAccess />;

  const items: AdminCategoryNode[] = tree.data?.items ?? [];
  const selected = selection.mode === 'edit' ? findCategory(items, selection.id) : null;

  return (
    <div className="stack">
      <PageHeader
        title="Categories"
        description="Two levels: categories and sub-categories. Slugs, field keys, field types and option values never change once saved (search, saved searches and listings use them)."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setSelection({ mode: 'create', parentId: null });
            }}
          >
            New category
          </button>
        }
      />
      {tree.error === null ? null : <ErrorBanner error={tree.error} />}
      <div className={styles.split}>
        <nav className="card" aria-label="Category tree">
          {tree.isSuccess && items.length === 0 ? <EmptyState text="No categories yet." /> : null}
          <ul className={styles.tree}>
            {items.map((node) => (
              <li key={node.id}>
                <TreeButton
                  category={node}
                  active={selection.mode === 'edit' && selection.id === node.id}
                  onSelect={() => {
                    setSelection({ mode: 'edit', id: node.id });
                  }}
                />
                <ul>
                  {node.children.map((child) => (
                    <li key={child.id}>
                      <TreeButton
                        category={child}
                        active={selection.mode === 'edit' && selection.id === child.id}
                        onSelect={() => {
                          setSelection({ mode: 'edit', id: child.id });
                        }}
                      />
                    </li>
                  ))}
                  <li>
                    <button
                      type="button"
                      className={styles.treeItem}
                      onClick={() => {
                        setSelection({ mode: 'create', parentId: node.id });
                      }}
                    >
                      <span className="muted">+ Sub-category</span>
                    </button>
                  </li>
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          {selection.mode === 'none' ? (
            <EmptyState text="Pick a category to edit, or create a new one." />
          ) : null}
          {selection.mode === 'edit' && selected === null && tree.isSuccess ? (
            <EmptyState text="This category no longer exists." />
          ) : null}
          {selected === null ? null : (
            <CategoryEditor
              key={`${selected.category.id}-${selected.category.updatedAt}`}
              category={selected.category}
              parent={selected.parent}
            />
          )}
          {selection.mode === 'create' ? (
            <CreateCategoryForm
              key={selection.parentId ?? 'top'}
              parent={
                selection.parentId === null
                  ? null
                  : (findCategory(items, selection.parentId)?.category ?? null)
              }
              onCreated={(id) => {
                setSelection({ mode: 'edit', id });
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function TreeButton(props: {
  readonly category: AdminCategory;
  readonly active: boolean;
  readonly onSelect: () => void;
}) {
  const { category } = props;
  return (
    <button
      type="button"
      className={props.active ? styles.treeItemActive : styles.treeItem}
      aria-current={props.active ? 'true' : undefined}
      onClick={props.onSelect}
    >
      <span>
        {category.name.en} <span className="muted">{category.slug}</span>
      </span>
      {category.isActive ? null : <Badge tone="neutral">closed</Badge>}
    </button>
  );
}

/** A new category (parent null) or sub-category; its fields are added in the editor afterwards. */
function CreateCategoryForm(props: {
  readonly parent: AdminCategory | null;
  readonly onCreated: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [slug, setSlug] = useState('');
  const [name, setName] = useState<LocalizedDraft>({ en: '', hi: '' });
  const [icon, setIcon] = useState('');
  const [sortOrder, setSortOrder] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);

  const create = useMutation({
    mutationFn: async (body: CreateCategoryRequest) =>
      unwrap(await adminCategoriesCreate({ client: adminClient, body })),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY });
      props.onCreated(created.id);
    },
  });

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        const order = sortOrder.trim();
        const parsed = createCategorySchema.safeParse({
          slug: slug.trim(),
          parentId: props.parent?.id ?? null,
          name: toLocalized(name) ?? { en: '' },
          icon: icon.trim() === '' ? null : icon.trim(),
          ...(order === '' ? {} : { sortOrder: /^\d+$/.test(order) ? Number(order) : Number.NaN }),
          isActive,
          attributeSchema: [],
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
        create.mutate(parsed.data);
      }}
    >
      <h2 className={styles.cardTitle}>
        {props.parent === null ? 'New category' : `New sub-category of ${props.parent.name.en}`}
      </h2>
      <div className="stack">
        <div className="row">
          <Field label="Slug (lowercase-with-dashes, cannot change later)">
            <input
              className="input"
              value={slug}
              maxLength={64}
              onChange={(event) => {
                setSlug(event.target.value);
              }}
            />
          </Field>
          <Field label="Icon (optional)">
            <input
              className="input"
              value={icon}
              maxLength={64}
              onChange={(event) => {
                setIcon(event.target.value);
              }}
            />
          </Field>
          <Field label="Order (optional)">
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
            Open now (leave closed until its fields are ready)
          </label>
        </div>
        <LocalizedInputs label="Name" value={name} onChange={setName} />
        {problems.length > 0 ? (
          <ul className={styles.problems}>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        {create.error === null ? null : <ErrorBanner error={create.error} />}
        <div>
          <button type="submit" className="btn btn-primary" disabled={create.isPending}>
            Create
          </button>
        </div>
      </div>
    </form>
  );
}
