import type { Notification } from '@bholtav/api-client';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { ListScreen } from '@/components/saved/list-screen';
import { useApiErrorReader } from '@/lib/api-error';
import { relativeTime } from '@/lib/buy/format';
import { useI18n } from '@/lib/i18n/i18n-context';
import { alertTarget, alertText } from '@/lib/saved/format';
import {
  useMarkNotificationsRead,
  useMarkSavedSearchSeen,
  useNotificationPages,
  useSavedSearches,
} from '@/lib/saved/queries';

function AlertRow({ notification, onPress }: { notification: Notification; onPress: () => void }) {
  const { t, language } = useI18n();
  const unread = notification.readAt === null;
  const text = alertText(notification, t, language);
  const time = relativeTime(notification.createdAt, language);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${text}, ${time}`}
      accessibilityState={{ selected: unread }}
      testID={`alert-${notification.id}`}
      onPress={onPress}
      className={`flex-row gap-3 rounded-lg border p-3 active:opacity-80 ${
        unread
          ? 'border-primary bg-surface dark:border-primary-dark dark:bg-surface-dark'
          : 'border-border bg-background dark:border-border-dark dark:bg-background-dark'
      }`}
    >
      <View
        className={`mt-1.5 h-2.5 w-2.5 rounded-full ${
          unread ? 'bg-primary dark:bg-primary-dark' : 'bg-transparent'
        }`}
      />
      <View className="flex-1 gap-1">
        <Text
          className={`text-base text-text dark:text-text-dark ${unread ? 'font-semibold' : ''}`}
        >
          {text}
        </Text>
        <Text className="text-xs text-text-muted dark:text-text-muted-dark">{time}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Alerts: in-app notifications about new items for saved searches and price drops on saved
 * items, newest first. Tapping one marks it read and opens the saved search or the item.
 * TODO(Step 16): the same alerts also arrive as push notifications.
 */
export function AlertsScreen({
  onOpenSearch,
  onOpenListing,
  onBack,
}: {
  onOpenSearch: (params: Record<string, string>) => void;
  onOpenListing: (listing: { id: string; title: string }) => void;
  onBack?: () => void;
}) {
  const { t, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const pages = useNotificationPages();
  const savedSearches = useSavedSearches();
  const markRead = useMarkNotificationsRead();
  const markSeen = useMarkSavedSearchSeen();
  const [error, setError] = useState<string | null>(null);

  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const unreadCount = pages.data?.pages[0]?.unreadCount ?? 0;

  const open = (notification: Notification) => {
    setError(null);
    if (notification.readAt === null) markRead.mutate({ ids: [notification.id] });
    const target = alertTarget(notification);
    if (target.kind === 'listing') {
      onOpenListing({ id: target.listingId, title: target.title });
      return;
    }
    const search = savedSearches.data?.items.find((item) => item.id === target.savedSearchId);
    if (search === undefined) {
      setError(translateCode('saved_search.not_found'));
      return;
    }
    markSeen.mutate(search.id);
    onOpenSearch(search.params);
  };

  return (
    <ListScreen<Notification>
      title={t('alerts.title')}
      onBack={onBack}
      headerExtra={
        <View className="gap-3">
          {error === null ? null : <Notice message={error} />}
          {unreadCount === 0 ? null : (
            <View className="flex-row items-center justify-between gap-3">
              <Text
                accessibilityLiveRegion="polite"
                className="text-sm text-text-muted dark:text-text-muted-dark"
              >
                {t('alerts.unread_count', { count: unreadCount })}
              </Text>
              <Button
                label={t('alerts.mark_all_read')}
                variant="ghost"
                loading={markRead.isPending}
                onPress={() => {
                  setError(null);
                  markRead.mutate(
                    { all: true },
                    {
                      onError: (cause) => {
                        setError(readError(cause).message);
                      },
                    },
                  );
                }}
              />
            </View>
          )}
        </View>
      }
      items={items}
      keyOf={(item) => item.id}
      renderItem={(item) => (
        <AlertRow
          notification={item}
          onPress={() => {
            open(item);
          }}
        />
      )}
      pending={pages.isPending}
      errorMessage={pages.isError ? readError(pages.error).message : null}
      onRetry={() => {
        void pages.refetch();
      }}
      emptyTitle={t('alerts.empty.title')}
      emptyBody={t('alerts.empty.body')}
      hasMore={pages.hasNextPage}
      loadingMore={pages.isFetchingNextPage}
      onLoadMore={() => {
        void pages.fetchNextPage();
      }}
      endText={t('alerts.end')}
    />
  );
}
