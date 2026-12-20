'use client';

import { myListingsList, type MyListingSummary } from '@bholtav/api-client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import styles from '@/components/sell/Sell.module.css';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatDate } from '@/lib/sell/format';
import { myListingsHref } from '@/lib/sell/my-listings';

/** Drafts shown on the Sell page (the rest are in My listings). */
const DRAFTS_SHOWN = 5;

type DraftsState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; items: readonly MyListingSummary[] };

/** The Sell tab: start a new listing or continue one of the latest drafts. */
export function SellEntryScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const [drafts, setDrafts] = useState<DraftsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    myListingsList({ client, query: { status: 'draft', limit: String(DRAFTS_SHOWN) } }).then(
      ({ data, error }) => {
        if (!active) return;
        setDrafts(
          data === undefined
            ? { status: 'error', key: apiError(error).key }
            : { status: 'ready', items: data.items },
        );
      },
      (thrown: unknown) => {
        if (active) setDrafts({ status: 'error', key: apiError(thrown).key });
      },
    );
    return () => {
      active = false;
    };
  }, [client, attempt]);

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>{t('sell.entry.title')}</h1>
      <p className={styles.muted}>{t('sell.entry.subtitle')}</p>
      <LinkButton href="/sell/new">{t('sell.entry.start')}</LinkButton>

      <section className={styles.stack} aria-labelledby="sell-drafts">
        <h2 id="sell-drafts" className={styles.stepHeading}>
          {t('sell.entry.drafts_title')}
        </h2>
        {drafts.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
        {drafts.status === 'error' ? (
          <>
            <Notice tone="error">{translateCode(drafts.key)}</Notice>
            <Button
              variant="secondary"
              onClick={() => {
                setDrafts({ status: 'loading' });
                setAttempt((value) => value + 1);
              }}
            >
              {t('common.retry')}
            </Button>
          </>
        ) : null}
        {drafts.status === 'ready' && drafts.items.length === 0 ? (
          <p className={styles.muted}>{t('sell.entry.drafts_empty')}</p>
        ) : null}
        {drafts.status === 'ready' && drafts.items.length > 0 ? (
          <ul className={styles.draftList}>
            {drafts.items.map((draft) => (
              <li key={draft.id}>
                <Link className={styles.draftLink} href={`/sell/${draft.id}`}>
                  <strong>{draft.title ?? t('myListings.card.untitled')}</strong>
                  <span className={styles.small}>
                    {t('sell.entry.draft_edited', {
                      date: formatDate(draft.updatedAt, language),
                    })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <LinkButton href={myListingsHref()} variant="secondary">
        {t('sell.entry.my_listings')}
      </LinkButton>
    </div>
  );
}
