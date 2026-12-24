import type { BlockedUser } from '@bholtav/validation';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { ListScreen } from '@/components/saved/list-screen';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useBlockedUsers } from '@/lib/moderation/queries';
import { type BlockResult, useBlockToggle } from '@/lib/moderation/use-block-toggle';
import { formatDate } from '@/lib/sell/format';

function BlockedUserRow({
  user,
  busy,
  onUnblock,
}: {
  user: BlockedUser;
  busy: boolean;
  onUnblock: () => void;
}) {
  const { t, language } = useI18n();
  const name = user.displayName ?? t('block.deleted_user');
  return (
    <View
      testID={`blocked-user-${user.id}`}
      className="flex-row items-center gap-3 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark"
    >
      <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-border dark:bg-border-dark">
        {user.avatarUrl === null ? (
          <Text className="text-lg font-bold text-text dark:text-text-dark">
            {name.trim().charAt(0).toLocaleUpperCase()}
          </Text>
        ) : (
          <Image
            source={{ uri: user.avatarUrl }}
            accessibilityLabel={t('product.seller.avatar', { name })}
            accessibilityIgnoresInvertColors
            style={{ width: '100%', height: '100%' }}
          />
        )}
      </View>
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-semibold text-text dark:text-text-dark">{name}</Text>
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('block.list.blocked_on', { date: formatDate(user.blockedAt, language) })}
        </Text>
      </View>
      <Button
        label={t('block.action.unblock')}
        variant="secondary"
        disabled={busy}
        onPress={onUnblock}
      />
    </View>
  );
}

/**
 * Blocked users (`/blocked-users`, Step 19): the people the user blocked, newest first, page by
 * page, each with Unblock (after a confirmation).
 */
export function BlockedUsersScreen({ onBack }: { onBack?: () => void }) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const blocked = useBlockedUsers();
  const [result, setResult] = useState<BlockResult | null>(null);
  const block = useBlockToggle(setResult);
  const items = blocked.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <ListScreen<BlockedUser>
      title={t('block.list.title')}
      onBack={onBack}
      headerExtra={
        <View className="gap-3">
          <Text className="text-base text-text-muted dark:text-text-muted-dark">
            {t('block.list.intro')}
          </Text>
          {result === null ? null : <Notice tone={result.tone} message={result.message} />}
        </View>
      }
      items={items}
      keyOf={(user) => user.id}
      renderItem={(user) => (
        <BlockedUserRow
          user={user}
          busy={block.pending}
          onUnblock={() => {
            setResult(null);
            block.confirm({ id: user.id, name: user.displayName }, false);
          }}
        />
      )}
      pending={blocked.isPending}
      errorMessage={blocked.isError ? readError(blocked.error).message : null}
      onRetry={() => {
        void blocked.refetch();
      }}
      emptyTitle={t('block.list.empty')}
      emptyBody=""
      hasMore={blocked.hasNextPage}
      loadingMore={blocked.isFetchingNextPage}
      onLoadMore={() => {
        void blocked.fetchNextPage();
      }}
      endText={t('block.list.end')}
    />
  );
}
