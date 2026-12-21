'use client';

import { MAX_SEARCH_TEXT_LENGTH } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useId, useState, type SubmitEvent } from 'react';
import { queryString } from '@/lib/browse/search-url';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './Browse.module.css';

export interface SearchBoxProps {
  /** Text shown at first (the current search). */
  initialQuery?: string;
  /**
   * Called with the trimmed text (empty = no text). Without it the box opens /search?q=…
   * (it is also a plain GET form, so it works before scripts load).
   */
  onSearch?: (q: string) => void;
}

/** The search field with its button. */
export function SearchBox({ initialQuery = '', onSearch }: SearchBoxProps) {
  const { t } = useI18n();
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(initialQuery);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = text.trim().replace(/\s+/g, ' ');
    if (onSearch !== undefined) {
      onSearch(q);
      return;
    }
    router.push(`/search${queryString(q === '' ? {} : { q })}`);
  };

  return (
    <form
      role="search"
      action="/search"
      method="get"
      className={styles.searchForm}
      onSubmit={onSubmit}
    >
      <label htmlFor={id} className={styles.visuallyHidden}>
        {t('search.input.label')}
      </label>
      <input
        id={id}
        name="q"
        type="search"
        className={styles.searchInput}
        placeholder={t('search.input.placeholder')}
        maxLength={MAX_SEARCH_TEXT_LENGTH}
        enterKeyHint="search"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <button type="submit" className={styles.searchButton}>
        {t('search.input.submit')}
      </button>
    </form>
  );
}
