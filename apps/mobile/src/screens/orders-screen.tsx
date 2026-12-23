import { ORDER_ROLES, type Order, type OrderRole } from '@bholtav/validation';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useOrderPages } from '@/lib/orders/queries';
import { formatDate, formatPrice } from '@/lib/sell/format';

const TAB_LABEL = { buyer: 'orders.tab.buying', seller: 'orders.tab.selling' } as const;
const EMPTY_TEXT = { buyer: 'orders.empty.buying', seller: 'orders.empty.selling' } as const;

function RoleTabs({ role, onChange }: { role: OrderRole; onChange: (role: OrderRole) => void }) {
  const { t } = useI18n();
  return (
    <View accessibilityRole="tablist" className="flex-row gap-2">
      {ORDER_ROLES.map((candidate) => {
        const selected = candidate === role;
        return (
          <Pressable
            key={candidate}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              onChange(candidate);
            }}
            className={`min-h-11 flex-1 items-center justify-center rounded-full border px-4 ${
              selected
                ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
                : 'border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark'
            }`}
          >
            <Text
              className={`text-sm font-medium ${
                selected
                  ? 'text-on-primary dark:text-on-primary-dark'
                  : 'text-text dark:text-text-dark'
              }`}
            >
              {t(TAB_LABEL[candidate])}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One row: cover, title, status, amount (buyer: total; seller: price), other side and date. */
function OrderRow({ order, onPress }: { order: Order; onPress: () => void }) {
  const { t, language } = useI18n();
  const amount = formatPrice(
    order.role === 'buyer' ? order.totalPaise : order.pricePaise,
    language,
  );
  const otherName = order.otherUser.displayName ?? t('chat.deleted_user');
  return (
    <Pressable
      testID={`order-${order.id}`}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row gap-3 rounded-lg border border-border bg-surface p-3 active:opacity-80 dark:border-border-dark dark:bg-surface-dark"
    >
      {order.listing.thumbnailUrl === null ? (
        <View className="h-16 w-16 rounded-md bg-border dark:bg-border-dark" />
      ) : (
        <Image
          source={{ uri: order.listing.thumbnailUrl }}
          accessible={false}
          accessibilityIgnoresInvertColors
          className="h-16 w-16 rounded-md"
        />
      )}
      <View className="flex-1 gap-0.5">
        <Text numberOfLines={2} className="text-base font-semibold text-text dark:text-text-dark">
          {order.listing.title}
        </Text>
        <Text className="text-base text-text dark:text-text-dark">
          {`${amount} · ${t(`order.method.${order.method}`)}`}
        </Text>
        <Text className="text-sm font-medium text-primary dark:text-primary-dark">
          {t(`order.status.${order.status}`)}
        </Text>
        <Text className="text-xs text-text-muted dark:text-text-muted-dark">
          {[
            order.role === 'buyer'
              ? t('order.other.seller', { name: otherName })
              : t('order.other.buyer', { name: otherName }),
            formatDate(order.createdAt, language),
          ].join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}

/** "My orders" (`/orders`): Buying and Selling tabs, newest first, more on scrolling. */
export function OrdersScreen({
  initialRole = 'buyer',
  onOpenOrder,
  onBack,
}: {
  initialRole?: OrderRole;
  onOpenOrder: (orderId: string) => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const [role, setRole] = useState<OrderRole>(initialRole);
  const pages = useOrderPages(role);
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];

  const loadMore = () => {
    if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <FlatList
        testID="orders-list"
        data={items}
        keyExtractor={(item) => item.id}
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
            <Heading title={t('orders.title')} />
            <RoleTabs role={role} onChange={setRole} />
          </View>
        }
        renderItem={({ item }) => (
          <OrderRow
            order={item}
            onPress={() => {
              onOpenOrder(item.id);
            }}
          />
        )}
        ListEmptyComponent={
          pages.isPending ? (
            <ActivityIndicator className="py-8" accessibilityLabel={t('common.loading')} />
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
            <Text className="py-8 text-center text-base text-text-muted dark:text-text-muted-dark">
              {t(EMPTY_TEXT[role])}
            </Text>
          )
        }
        ListFooterComponent={
          pages.hasNextPage ? (
            <Button
              label={t('myListings.load_more')}
              variant="secondary"
              loading={pages.isFetchingNextPage}
              onPress={loadMore}
            />
          ) : items.length > 0 && pages.isSuccess ? (
            <Text className="py-2 text-center text-sm text-text-muted dark:text-text-muted-dark">
              {t('orders.end')}
            </Text>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
