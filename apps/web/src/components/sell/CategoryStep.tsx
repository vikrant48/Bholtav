'use client';

import type { CategoryTreeNode } from '@bholtav/api-client';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { findCategory, localized } from '@/lib/sell/format';
import styles from './Sell.module.css';

export interface CategoryStepProps {
  /** The category tree (null while loading). */
  tree: readonly CategoryTreeNode[] | null;
  /** Message key when the tree could not be loaded. */
  loadError: string | null;
  onRetry: () => void;
  /** The listing's category (a sub-category, or a top-level category without children). */
  selectedId: string | null;
  onSelect: (categoryId: string) => void;
  busy?: boolean;
  readOnly?: boolean;
}

/** Step 1: a top-level category, then one of its sub-categories. */
export function CategoryStep({
  tree,
  loadError,
  onRetry,
  selectedId,
  onSelect,
  busy = false,
  readOnly = false,
}: CategoryStepProps) {
  const { t, translateCode, language } = useI18n();
  // The top-level category whose sub-categories are shown (null: the list of top-level ones).
  const [openId, setOpenId] = useState<string | null>(null);
  const [userClosed, setUserClosed] = useState(false);

  if (loadError !== null) {
    return (
      <div className={styles.stack}>
        <Notice tone="error">{translateCode(loadError, 'sell.category.load_failed')}</Notice>
        <Button variant="secondary" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }
  if (tree === null) return <p role="status">{t('common.loading')}</p>;

  const selected = findCategory(tree, selectedId);
  // Open the selected category's group until the seller goes back to all categories.
  const effectiveOpenId = openId ?? (userClosed ? null : (selected?.top.id ?? null));
  const open = tree.find((top) => top.id === effectiveOpenId) ?? null;
  const disabled = busy || readOnly;

  if (open === null || open.children.length === 0) {
    return (
      <ul className={styles.choices} aria-label={t('sell.category.all')}>
        {tree.map((top) => (
          <li key={top.id}>
            <button
              type="button"
              className={styles.choice}
              disabled={disabled}
              aria-pressed={selected?.top.id === top.id}
              onClick={() => {
                if (top.children.length === 0) {
                  if (top.isLeaf) onSelect(top.id);
                  return;
                }
                setOpenId(top.id);
                setUserClosed(false);
              }}
            >
              {localized(top.name, language)}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className={styles.stack}>
      <div className={styles.row}>
        <Button
          variant="ghost"
          inline
          onClick={() => {
            setOpenId(null);
            setUserClosed(true);
          }}
        >
          {`← ${t('sell.category.all')}`}
        </Button>
      </div>
      <h3 className={styles.sectionTitle}>
        {t('sell.category.choose_sub', { category: localized(open.name, language) })}
      </h3>
      <ul className={styles.choices}>
        {open.children
          .filter((child) => child.isLeaf)
          .map((child) => (
            <li key={child.id}>
              <button
                type="button"
                className={styles.choice}
                disabled={disabled}
                aria-pressed={selected?.category.id === child.id}
                onClick={() => {
                  onSelect(child.id);
                }}
              >
                {localized(child.name, language)}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
