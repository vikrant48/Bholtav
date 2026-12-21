import type { ReactElement, ReactNode } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';

/**
 * A full-screen list with a back button, a title, loading / error / empty states and (for
 * paged lists) loading more at the end. Used by Favourites, Saved searches, Alerts and Recently
 * viewed.
 */
export function ListScreen<T>({
  title,
  onBack,
  headerExtra,
  items,
  keyOf,
  renderItem,
  pending,
  errorMessage,
  onRetry,
  emptyTitle,
  emptyBody,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  endText,
}: {
  title: string;
  onBack?: (() => void) | undefined;
  /** Shown under the title (actions, notices). */
  headerExtra?: ReactNode;
  items: readonly T[];
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement;
  pending: boolean;
  /** Translated load error, or null. */
  errorMessage: string | null;
  onRetry: () => void;
  emptyTitle: string;
  emptyBody: string;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Shown after the last item of a paged list. */
  endText?: string;
}) {
  const { t } = useI18n();
  const loadMore = () => {
    if (hasMore && !loadingMore) onLoadMore?.();
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <FlatList
        data={items}
        keyExtractor={keyOf}
        contentContainerClassName="grow gap-3 px-4 py-4"
        onEndReachedThreshold={0.5}
        onEndReached={loadMore}
        ListHeaderComponent={
          <View className="gap-3">
            {onBack === undefined ? null : (
              <View className="flex-row">
                <Button label={t('common.back')} variant="ghost" onPress={onBack} />
              </View>
            )}
            <Heading title={title} />
            {headerExtra}
          </View>
        }
        renderItem={({ item }) => renderItem(item)}
        ListEmptyComponent={
          pending ? (
            <ActivityIndicator className="py-8" accessibilityLabel={t('common.loading')} />
          ) : errorMessage !== null ? (
            <View className="gap-3 py-4">
              <Notice message={errorMessage} />
              <Button label={t('common.retry')} variant="secondary" onPress={onRetry} />
            </View>
          ) : (
            <View className="items-center gap-2 py-8">
              <Text className="text-center text-lg font-semibold text-text dark:text-text-dark">
                {emptyTitle}
              </Text>
              <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
                {emptyBody}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          hasMore ? (
            <Button
              label={t('search.results.load_more')}
              variant="secondary"
              loading={loadingMore}
              onPress={loadMore}
            />
          ) : items.length > 0 && endText !== undefined ? (
            <Text className="py-4 text-center text-sm text-text-muted dark:text-text-muted-dark">
              {endText}
            </Text>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
