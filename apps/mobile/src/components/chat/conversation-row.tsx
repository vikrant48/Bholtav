import type { Conversation } from '@bholtav/api-client';
import { Image, Pressable, Text, View } from 'react-native';
import { lastMessageText, listTime, userName } from '@/lib/chat/format';
import { useI18n } from '@/lib/i18n/i18n-context';

/** The unread count of a chat (or of all chats), as a pill. */
export function UnreadBadge({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return (
    <View
      accessibilityLabel={t('chat.unread_badge', { count })}
      className="min-w-6 items-center justify-center rounded-full bg-primary px-2 py-0.5 dark:bg-primary-dark"
    >
      <Text className="text-xs font-bold text-on-primary dark:text-on-primary-dark">
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

/** One chat in the chat list: item photo and title, the other member, last message, time. */
export function ConversationRow({
  conversation,
  viewerId,
  onPress,
}: {
  conversation: Conversation;
  viewerId: string | null;
  onPress: () => void;
}) {
  const { t, language } = useI18n();
  const name = userName(conversation.otherUser, t);
  const message = lastMessageText(conversation, viewerId, t);
  const time =
    conversation.lastMessage === null ? '' : listTime(conversation.lastMessage.createdAt, language);
  const unread = conversation.unreadCount > 0;
  const unavailable = conversation.listing.status === 'unavailable';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t('chat.row.label', {
        name,
        listing: conversation.listing.title,
        message,
        time,
      })}
      accessibilityHint={unread ? t('chat.unread_badge', { count: conversation.unreadCount }) : ''}
      testID={`conversation-${conversation.id}`}
      onPress={onPress}
      className="flex-row items-center gap-3 border-b border-border py-3 active:opacity-80 dark:border-border-dark"
    >
      {conversation.listing.coverThumbUrl === null ? (
        <View className="h-14 w-14 rounded-md bg-surface dark:bg-surface-dark" />
      ) : (
        <Image
          source={{ uri: conversation.listing.coverThumbUrl }}
          accessibilityIgnoresInvertColors
          className="h-14 w-14 rounded-md bg-surface dark:bg-surface-dark"
        />
      )}
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text
            numberOfLines={1}
            className={`flex-1 text-base text-text dark:text-text-dark ${unread ? 'font-bold' : 'font-semibold'}`}
          >
            {name}
          </Text>
          <Text
            className={`text-xs ${unread ? 'font-semibold text-primary dark:text-primary-dark' : 'text-text-muted dark:text-text-muted-dark'}`}
          >
            {time}
          </Text>
        </View>
        <Text numberOfLines={1} className="text-sm text-text-muted dark:text-text-muted-dark">
          {unavailable
            ? `${conversation.listing.title} · ${t('chat.listing.unavailable')}`
            : conversation.listing.title}
        </Text>
        <View className="flex-row items-center gap-2">
          <Text
            numberOfLines={1}
            className={`flex-1 text-sm ${unread ? 'font-semibold text-text dark:text-text-dark' : 'text-text-muted dark:text-text-muted-dark'}`}
          >
            {message}
          </Text>
          <UnreadBadge count={conversation.unreadCount} />
        </View>
      </View>
    </Pressable>
  );
}

/** A grey placeholder row while the list loads. */
export function ConversationSkeleton() {
  return (
    <View className="flex-row items-center gap-3 border-b border-border py-3 dark:border-border-dark">
      <View className="h-14 w-14 rounded-md bg-surface dark:bg-surface-dark" />
      <View className="flex-1 gap-2">
        <View className="h-4 w-2/5 rounded bg-surface dark:bg-surface-dark" />
        <View className="h-3 w-3/5 rounded bg-surface dark:bg-surface-dark" />
        <View className="h-3 w-4/5 rounded bg-surface dark:bg-surface-dark" />
      </View>
    </View>
  );
}
