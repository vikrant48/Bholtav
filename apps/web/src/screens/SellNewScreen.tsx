'use client';

import { listingsCreate } from '@bholtav/api-client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Notice } from '@/components/Notice';
import { CategoryStep } from '@/components/sell/CategoryStep';
import styles from '@/components/sell/Sell.module.css';
import { WizardProgress } from '@/components/sell/WizardProgress';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { useCategoryTree } from '@/lib/sell/use-categories';

/**
 * `/sell/new`: step 1 before a draft exists. Choosing the category creates the draft
 * (POST /v1/listings) and continues in `/sell/{id}/details`.
 */
export function SellNewScreen() {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const tree = useCategoryTree(client);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSelect = async (categoryId: string) => {
    setBusy(true);
    setError(null);
    try {
      const { data, error: createError } = await listingsCreate({ client, body: { categoryId } });
      if (data !== undefined) {
        // Stay busy until the wizard opens (no second draft from a double click).
        router.replace(`/sell/${data.id}/details`);
        return;
      }
      setError(apiError(createError).key);
    } catch (thrown) {
      setError(apiError(thrown).key);
    }
    setBusy(false);
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>{t('sell.title')}</h1>
      <WizardProgress step="category" canOpen={() => false} onOpen={() => undefined} />
      <section className={styles.stack} aria-labelledby="sell-step-heading">
        <h2 id="sell-step-heading" className={styles.stepHeading}>
          {t('sell.category.title')}
        </h2>
        <p className={styles.muted}>{t('sell.category.subtitle')}</p>
        {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}
        {busy ? <p role="status">{t('sell.entry.creating')}</p> : null}
        <CategoryStep
          tree={tree.tree}
          loadError={tree.error}
          onRetry={tree.retry}
          selectedId={null}
          busy={busy}
          onSelect={(categoryId) => {
            void onSelect(categoryId);
          }}
        />
      </section>
    </div>
  );
}
