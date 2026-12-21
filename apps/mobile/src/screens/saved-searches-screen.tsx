import type { SavedSearch } from '@bholtav/api-client';
import { useState } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';
import { Notice } from '@/components/notice';
import { ListScreen } from '@/components/saved/list-screen';
import { SavedSearchSheet } from '@/components/saved/saved-search-sheet';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { newCountText } from '@/lib/saved/format';
import {
  useDeleteSavedSearch,
  useMarkSavedSearchSeen,
  useSavedSearches,
  useUpdateSavedSearch,
} from '@/lib/saved/queries';

type ShownNotice = { tone: 'error' | 'success'; message: string } | null;

function SavedSearchRow({
  search,
  busy,
  onOpen,
  onToggleAlerts,
  onRename,
  onDelete,
}: {
  search: SavedSearch;
  busy: boolean;
  onOpen: () => void;
  onToggleAlerts: (enabled: boolean) => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const badge = newCountText(search.newMatchCount, t);
  const alertsLabel = search.alertsEnabled
    ? t('savedSearches.alerts_on')
    : t('savedSearches.alerts_off');
  return (
    <View
      testID={`saved-search-${search.id}`}
      className="gap-2 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark"
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[search.name, badge].filter((part) => part !== null).join(', ')}
        accessibilityHint={t('savedSearches.open')}
        onPress={onOpen}
        className="min-h-11 flex-row items-center gap-2 active:opacity-70"
      >
        <Text
          numberOfLines={2}
          className="flex-1 text-base font-semibold text-text dark:text-text-dark"
        >
          {search.name}
        </Text>
        {badge === null ? null : (
          <Text className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-on-primary dark:bg-primary-dark dark:text-on-primary-dark">
            {badge}
          </Text>
        )}
      </Pressable>
      <View className="min-h-11 flex-row items-center justify-between gap-2">
        <Text className="flex-1 text-sm text-text-muted dark:text-text-muted-dark">
          {alertsLabel}
        </Text>
        <Switch
          accessibilityLabel={`${t('savedSearches.alerts_label')}: ${search.name}`}
          value={search.alertsEnabled}
          disabled={busy}
          onValueChange={onToggleAlerts}
        />
      </View>
      <View className="flex-row gap-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('savedSearches.rename')}: ${search.name}`}
          disabled={busy}
          onPress={onRename}
          className="min-h-11 justify-center active:opacity-70"
        >
          <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
            {t('savedSearches.rename')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('savedSearches.delete')}: ${search.name}`}
          disabled={busy}
          onPress={onDelete}
          className="min-h-11 justify-center active:opacity-70"
        >
          <Text className="text-sm font-semibold text-danger dark:text-danger-dark">
            {t('savedSearches.delete')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Saved searches: each with its "N new" badge, an alerts switch, rename and delete. Tapping one
 * opens its results and marks its new items as seen.
 */
export function SavedSearchesScreen({
  onOpenSearch,
  onBack,
}: {
  /** Opens the search with the saved parameters. */
  onOpenSearch: (params: Record<string, string>) => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const list = useSavedSearches();
  const update = useUpdateSavedSearch();
  const remove = useDeleteSavedSearch();
  const markSeen = useMarkSavedSearchSeen();
  const [notice, setNotice] = useState<ShownNotice>(null);
  const [renaming, setRenaming] = useState<SavedSearch | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);

  const busyId = update.isPending
    ? update.variables.id
    : remove.isPending
      ? remove.variables
      : null;

  const showError = (error: unknown) => {
    setNotice({ tone: 'error', message: readError(error).message });
  };

  const open = (search: SavedSearch) => {
    if (search.newMatchCount > 0) markSeen.mutate(search.id);
    onOpenSearch(search.params);
  };

  const toggleAlerts = (search: SavedSearch, alertsEnabled: boolean) => {
    setNotice(null);
    update.mutate({ id: search.id, patch: { alertsEnabled } }, { onError: showError });
  };

  const confirmDelete = (search: SavedSearch) => {
    Alert.alert(
      t('savedSearches.delete'),
      t('savedSearches.delete_confirm', { name: search.name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('savedSearches.delete'),
          style: 'destructive',
          onPress: () => {
            setNotice(null);
            remove.mutate(search.id, {
              onSuccess: () => {
                setNotice({ tone: 'success', message: t('savedSearches.deleted') });
              },
              onError: showError,
            });
          },
        },
      ],
    );
  };

  return (
    <>
      <ListScreen<SavedSearch>
        title={t('savedSearches.title')}
        onBack={onBack}
        headerExtra={
          notice === null ? null : <Notice tone={notice.tone} message={notice.message} />
        }
        items={list.data?.items ?? []}
        keyOf={(item) => item.id}
        renderItem={(item) => (
          <SavedSearchRow
            search={item}
            busy={busyId === item.id}
            onOpen={() => {
              open(item);
            }}
            onToggleAlerts={(enabled) => {
              toggleAlerts(item, enabled);
            }}
            onRename={() => {
              setRenameError(null);
              setRenaming(item);
            }}
            onDelete={() => {
              confirmDelete(item);
            }}
          />
        )}
        pending={list.isPending}
        errorMessage={list.isError ? readError(list.error).message : null}
        onRetry={() => {
          void list.refetch();
        }}
        emptyTitle={t('savedSearches.empty.title')}
        emptyBody={t('savedSearches.empty.body')}
      />
      {renaming === null ? null : (
        <SavedSearchSheet
          title={t('savedSearches.rename_title')}
          initialName={renaming.name}
          showAlertsSwitch={false}
          saving={update.isPending}
          error={renameError}
          onSubmit={({ name }) => {
            setRenameError(null);
            update.mutate(
              { id: renaming.id, patch: { name } },
              {
                onSuccess: () => {
                  setRenaming(null);
                  setNotice({ tone: 'success', message: t('savedSearches.updated') });
                },
                onError: (error) => {
                  setRenameError(readError(error).message);
                },
              },
            );
          }}
          onClose={() => {
            setRenaming(null);
          }}
        />
      )}
    </>
  );
}
