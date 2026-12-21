import type { RecentlyViewedItem, SavedListing } from '@bholtav/api-client';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { ListScreen } from '@/components/saved/list-screen';
import { SavedListingRow } from '@/components/saved/saved-listing';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useClearRecentlyViewed, useRecentlyViewed } from '@/lib/saved/queries';

/**
 * Recently viewed: the last items the buyer opened (kept on the account, the same on every
 * device), newest first, with "Clear" (after a confirmation).
 */
export function RecentlyViewedScreen({
  onOpenListing,
  onBack,
}: {
  onOpenListing: (listing: SavedListing) => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const recent = useRecentlyViewed();
  const clear = useClearRecentlyViewed();
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; message: string } | null>(null);
  const items = recent.data?.items ?? [];

  const confirmClear = () => {
    Alert.alert(t('recentlyViewed.title'), t('recentlyViewed.clear_confirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('recentlyViewed.clear'),
        style: 'destructive',
        onPress: () => {
          setNotice(null);
          clear.mutate(undefined, {
            onSuccess: () => {
              setNotice({ tone: 'success', message: t('recentlyViewed.cleared') });
            },
            onError: (error) => {
              setNotice({ tone: 'error', message: readError(error).message });
            },
          });
        },
      },
    ]);
  };

  return (
    <ListScreen<RecentlyViewedItem>
      title={t('recentlyViewed.title')}
      onBack={onBack}
      headerExtra={
        <View className="gap-3">
          {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}
          {items.length === 0 ? null : (
            <Button
              label={t('recentlyViewed.clear')}
              variant="secondary"
              loading={clear.isPending}
              onPress={confirmClear}
            />
          )}
        </View>
      }
      items={items}
      keyOf={(item) => item.listing.id}
      renderItem={(item) => <SavedListingRow listing={item.listing} onPress={onOpenListing} />}
      pending={recent.isPending}
      errorMessage={recent.isError ? readError(recent.error).message : null}
      onRetry={() => {
        void recent.refetch();
      }}
      emptyTitle={t('recentlyViewed.empty.title')}
      emptyBody={t('recentlyViewed.empty.body')}
    />
  );
}
