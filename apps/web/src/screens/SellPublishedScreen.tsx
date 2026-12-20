'use client';

import { LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import styles from '@/components/sell/Sell.module.css';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { myListingsHref } from '@/lib/sell/my-listings';

/** After Publish: the listing waits for automatic review. */
export function SellPublishedScreen() {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>{t('sell.published.title')}</h1>
      <Notice tone="success">{t('sell.published.body')}</Notice>
      <LinkButton href={myListingsHref('pending_review')}>
        {t('sell.published.my_listings')}
      </LinkButton>
      <LinkButton href="/sell/new" variant="secondary">
        {t('sell.published.sell_another')}
      </LinkButton>
    </div>
  );
}
