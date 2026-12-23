import type { Conversation } from '@bholtav/api-client';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { ConnectionBanner } from '@/components/chat/connection-banner';
import { ConversationRow, ConversationSkeleton } from '@/components/chat/conversation-row';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useConversationPages } from '@/lib/chat/queries';
import { useI18n } from '@/lib/i18n/i18n-context';

const SKELETON_ROWS = 6;

/**
 * Chats tab: the user's chats as buyer and seller, newest message first (pages load while
 * scrolling). Rows update live from the realtime connection (new messages move a chat to the top,
 * unread counts, read receipts).
 */
export function ChatsScreen({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const { user } = useAuth();
  const pages = useConversationPages();
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const loadMore = () => {
    if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <ConnectionBanner />
      <FlatList<Conversation>
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerClassName="grow px-4 pb-4"
        onEndReachedThreshold={0.5}
        onEndReached={loadMore}
        refreshControl={
          <RefreshControl
            refreshing={pages.isRefetching && !pages.isFetchingNextPage}
            onRefresh={() => {
              void pages.refetch();
            }}
          />
        }
        ListHeaderComponent={
          <View className="py-4">
            <Heading title={t('chat.list.title')} />
          </View>
        }
        renderItem={({ item }) => (
          <ConversationRow
            conversation={item}
            viewerId={user?.id ?? null}
            onPress={() => {
              onOpenChat(item.id);
            }}
          />
        )}
        ListEmptyComponent={
          pages.isPending ? (
            <View accessibilityLabel={t('common.loading')} testID="chats-loading">
              {Array.from({ length: SKELETON_ROWS }, (_, index) => (
                <ConversationSkeleton key={index} />
              ))}
            </View>
          ) : pages.isError ? (
            <View className="gap-3 py-4">
              <Notice message={readError(pages.error).message} />
              <Button
                label={t('common.retry')}
                variant="secondary"
                onPress={() => {
                  void pages.refetch();
                }}
              />
            </View>
          ) : (
            <View className="items-center gap-2 py-8">
              <Text className="text-center text-lg font-semibold text-text dark:text-text-dark">
                {t('chat.list.empty.title')}
              </Text>
              <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
                {t('chat.list.empty.body')}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          pages.hasNextPage ? (
            <View className="pt-3">
              <Button
                label={t('search.results.load_more')}
                variant="secondary"
                loading={pages.isFetchingNextPage}
                onPress={loadMore}
              />
            </View>
          ) : items.length > 0 ? (
            <Text className="py-4 text-center text-sm text-text-muted dark:text-text-muted-dark">
              {t('chat.list.end')}
            </Text>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
