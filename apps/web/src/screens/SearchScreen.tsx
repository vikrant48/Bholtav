'use client';

import type { CategoryTreeNode } from '@bholtav/validation';
import { LocationPicker } from '@/components/browse/LocationPicker';
import { SearchExperience } from '@/components/browse/SearchExperience';
import styles from '@/components/browse/Browse.module.css';
import type { BuyerLocation } from '@/lib/browse/location';
import { NOTHING_LOCKED, type SearchState, type SearchView } from '@/lib/browse/search-url';
import { useI18n } from '@/lib/i18n/I18nProvider';

export interface SearchScreenProps {
  initialState: SearchState;
  initialView: SearchView;
  categories: readonly CategoryTreeNode[];
  buyerLocation: BuyerLocation | null;
}

/** The Search tab: results are fetched in the browser (the page is not indexed). */
export function SearchScreen({
  initialState,
  initialView,
  categories,
  buyerLocation,
}: SearchScreenProps) {
  const { t } = useI18n();
  return (
    <div className={styles.page}>
      <div className={styles.sectionHeader}>
        <h1 className={styles.h1}>{t('tabs.search')}</h1>
        <LocationPicker location={buyerLocation} />
      </div>
      <SearchExperience
        basePath="/search"
        initialState={initialState}
        initialView={initialView}
        locked={NOTHING_LOCKED}
        categories={categories}
        buyerLocation={buyerLocation}
      />
    </div>
  );
}
