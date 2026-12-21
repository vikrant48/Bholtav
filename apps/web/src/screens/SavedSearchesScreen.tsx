'use client';

import {
  savedSearchesDelete,
  savedSearchesList,
  savedSearchesUpdate,
  type Client,
  type SavedSearch,
} from '@bholtav/api-client';
import {
  MAX_SAVED_SEARCH_NEW_MATCH_COUNT,
  SAVED_SEARCH_NAME_MAX,
  savedSearchNameSchema,
} from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type SubmitEvent } from 'react';
import browseStyles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Dialog } from '@/components/Dialog';
import styles from '@/components/favorites/Favorites.module.css';
import { Notice } from '@/components/Notice';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatDate } from '@/lib/sell/format';
import { openSavedSearch } from '@/lib/saved-searches/saved-search';
import { firstError } from '@/lib/validation';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; items: readonly SavedSearch[] };

async function loadList(client: Client): Promise<ListState> {
  try {
    const { data, error } = await savedSearchesList({ client });
    return data === undefined
      ? { status: 'error', key: apiError(error).key }
      : { status: 'ready', items: data.items };
  } catch (thrown) {
    return { status: 'error', key: apiError(thrown).key };
  }
}

function RenameDialog({
  search,
  onClose,
  onRenamed,
}: {
  search: SavedSearch;
  onClose: () => void;
  onRenamed: (updated: SavedSearch) => void;
}) {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const [name, setName] = useState(search.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = savedSearchNameSchema.safeParse(name);
    if (!parsed.success) {
      setError(firstError(parsed.error));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { data, error: failure } = await savedSearchesUpdate({
        client,
        path: { id: search.id },
        body: { name: parsed.data },
      });
      if (data !== undefined) onRenamed(data);
      else setError(apiError(failure).key);
    } catch (thrown) {
      setError(apiError(thrown).key);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t('savedSearches.rename_title')}
      closeLabel={t('common.close')}
      onClose={onClose}
    >
      <form
        noValidate
        onSubmit={(event) => {
          void onSubmit(event);
        }}
      >
        <TextField
          label={t('savedSearches.name_label')}
          hint={t('savedSearches.name_hint')}
          error={error === null ? null : translateCode(error)}
          value={name}
          maxLength={SAVED_SEARCH_NAME_MAX * 2}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <div className={styles.actions}>
          <Button type="submit" inline busy={busy}>
            {t('savedSearches.rename')}
          </Button>
          <Button type="button" inline variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** "Saved searches": each with its "N new" count, alerts switch, rename and delete. */
export function SavedSearchesScreen() {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<AppMessageKey | null>(null);
  const [renaming, setRenaming] = useState<SavedSearch | null>(null);
  const [deleting, setDeleting] = useState<SavedSearch | null>(null);

  useEffect(() => {
    let active = true;
    void loadList(client).then((state) => {
      if (active) setList(state);
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  const replaceItem = (updated: SavedSearch) => {
    setList((current) =>
      current.status === 'ready'
        ? {
            ...current,
            items: current.items.map((item) => (item.id === updated.id ? updated : item)),
          }
        : current,
    );
  };

  const setAlerts = async (search: SavedSearch, alertsEnabled: boolean) => {
    setBusy(search.id);
    setActionError(null);
    setSuccess(null);
    // Optimistic: the switch moves at once and moves back if the API refuses.
    replaceItem({ ...search, alertsEnabled });
    try {
      const { data, error } = await savedSearchesUpdate({
        client,
        path: { id: search.id },
        body: { alertsEnabled },
      });
      if (data !== undefined) {
        replaceItem(data);
        setSuccess('savedSearches.updated');
      } else {
        replaceItem(search);
        setActionError(apiError(error).key);
      }
    } catch (thrown) {
      replaceItem(search);
      setActionError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (search: SavedSearch) => {
    setBusy(search.id);
    setActionError(null);
    setSuccess(null);
    try {
      const { error, response } = await savedSearchesDelete({ client, path: { id: search.id } });
      if (response?.ok === true) {
        setDeleting(null);
        setSuccess('savedSearches.deleted');
        setList((current) =>
          current.status === 'ready'
            ? { ...current, items: current.items.filter((item) => item.id !== search.id) }
            : current,
        );
        return;
      }
      setActionError(apiError(error).key);
    } catch (thrown) {
      setActionError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t('savedSearches.title')}</h1>
      {success === null ? null : <Notice tone="success">{t(success)}</Notice>}
      {actionError !== null && deleting === null ? (
        <Notice tone="error">{translateCode(actionError)}</Notice>
      ) : null}
      {list.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
      {list.status === 'error' ? (
        <>
          <Notice tone="error">{translateCode(list.key)}</Notice>
          <Button
            inline
            variant="secondary"
            onClick={() => {
              setList({ status: 'loading' });
              setReload((value) => value + 1);
            }}
          >
            {t('common.retry')}
          </Button>
        </>
      ) : null}
      {list.status === 'ready' && list.items.length === 0 ? (
        <div className={browseStyles.empty}>
          <h2 className={browseStyles.emptyTitle}>{t('savedSearches.empty.title')}</h2>
          <p className={browseStyles.muted}>{t('savedSearches.empty.body')}</p>
          <LinkButton href="/search" inline variant="secondary">
            {t('tabs.search')}
          </LinkButton>
        </div>
      ) : null}
      {list.status === 'ready' && list.items.length > 0 ? (
        <ul className={styles.items}>
          {list.items.map((search) => (
            <li key={search.id} className={styles.item}>
              <div className={styles.body}>
                <h2 className={styles.itemTitle}>{search.name}</h2>
                <div className={styles.badges}>
                  {search.newMatchCount > 0 ? (
                    <span className={[browseStyles.badge, browseStyles.badgeInfo].join(' ')}>
                      {search.newMatchCount >= MAX_SAVED_SEARCH_NEW_MATCH_COUNT
                        ? t('savedSearches.new_count_max')
                        : t('savedSearches.new_count', { count: search.newMatchCount })}
                    </span>
                  ) : null}
                  <span className={styles.meta}>
                    {search.alertsEnabled
                      ? t('savedSearches.alerts_on')
                      : t('savedSearches.alerts_off')}
                  </span>
                  <span className={styles.meta}>
                    <time dateTime={search.createdAt}>
                      {formatDate(search.createdAt, language)}
                    </time>
                  </span>
                </div>
                <label className={styles.toggle}>
                  <input
                    type="checkbox"
                    checked={search.alertsEnabled}
                    disabled={busy !== null}
                    onChange={(event) => {
                      void setAlerts(search, event.target.checked);
                    }}
                  />
                  {t('savedSearches.alerts_label')}
                </label>
                <div className={styles.actions}>
                  <Button
                    inline
                    onClick={() => {
                      void openSavedSearch(client, search, (href) => {
                        router.push(href);
                      });
                    }}
                  >
                    {t('savedSearches.open')}
                  </Button>
                  <Button
                    inline
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={() => {
                      setSuccess(null);
                      setRenaming(search);
                    }}
                  >
                    {t('savedSearches.rename')}
                  </Button>
                  <Button
                    inline
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => {
                      setActionError(null);
                      setDeleting(search);
                    }}
                  >
                    {t('savedSearches.delete')}
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {renaming === null ? null : (
        <RenameDialog
          search={renaming}
          onClose={() => {
            setRenaming(null);
          }}
          onRenamed={(updated) => {
            setRenaming(null);
            replaceItem(updated);
            setSuccess('savedSearches.updated');
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={t('savedSearches.delete')}
        body={deleting === null ? '' : t('savedSearches.delete_confirm', { name: deleting.name })}
        confirmLabel={t('savedSearches.delete')}
        cancelLabel={t('common.cancel')}
        busy={deleting !== null && busy === deleting.id}
        onConfirm={() => {
          if (deleting !== null) void remove(deleting);
        }}
        onCancel={() => {
          setDeleting(null);
          setActionError(null);
        }}
      >
        {actionError === null ? null : <Notice tone="error">{translateCode(actionError)}</Notice>}
      </ConfirmDialog>
    </div>
  );
}
