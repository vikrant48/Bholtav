'use client';

import type { RecentlyViewedItem } from '@bholtav/api-client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { useAuth } from '@/lib/auth/AuthProvider';
import { loadRecentlyViewed } from '@/lib/favorites/recently-viewed';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { SavedListingTile } from './SavedListingItem';

/** How many recently viewed listings the home row shows. */
const ROW_SIZE = 10;

/** "Recently viewed" row on the home page (signed-in users with a history only). */
export function RecentlyViewedRow() {
  const { t } = useI18n();
  const { status, session, client } = useAuth();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [state, setState] = useState<{
    userId: string;
    items: readonly RecentlyViewedItem[];
  } | null>(null);

  useEffect(() => {
    if (userId === null) return;
    let active = true;
    void loadRecentlyViewed(client).then((result) => {
      // A failed history is not worth an error on the home page: the row is left out.
      if (active && result.ok) setState({ userId, items: result.items.slice(0, ROW_SIZE) });
    });
    return () => {
      active = false;
    };
  }, [client, userId]);

  const items = userId !== null && state?.userId === userId ? state.items : [];
  if (items.length === 0) return null;
  return (
    <section className={styles.section} aria-labelledby="home-recently-viewed">
      <div className={styles.sectionHeader}>
        <h2 id="home-recently-viewed" className={styles.sectionTitle}>
          {t('recentlyViewed.title')}
        </h2>
        <Link href="/recently-viewed">{t('common.see_all')}</Link>
      </div>
      <ul className={styles.row}>
        {items.map((item) => (
          <li key={item.listing.id}>
            <SavedListingTile listing={item.listing} />
          </li>
        ))}
      </ul>
    </section>
  );
}
