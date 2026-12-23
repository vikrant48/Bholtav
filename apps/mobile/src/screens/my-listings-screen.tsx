import type { MyListingSummary } from '@bholtav/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice, type NoticeTone } from '@/components/notice';
import { type ListingAction, ListingCard } from '@/components/sell/listing-card';
import { useApiErrorReader } from '@/lib/api-error';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';
import { offerKeys, useOpenOfferCounts } from '@/lib/offers/queries';
import { orderKeys, relistListing, useRelistableListingIds } from '@/lib/orders/queries';
import {
  deleteListing,
  listingKeys,
  markListingSold,
  MY_LISTINGS_TABS,
  type MyListingsTab,
  renewListing,
  useMyListingsPages,
} from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

type ServerAction = Exclude<ListingAction, 'open' | 'view'>;

const SUCCESS: Record<ServerAction, AppMessageKey> = {
  mark_sold: 'myListings.success.marked_sold',
  renew: 'myListings.success.renewed',
  relist: 'listing.relisted',
  delete: 'myListings.success.removed',
};

function StatusTabs({
  tab,
  onChange,
}: {
  tab: MyListingsTab;
  onChange: (tab: MyListingsTab) => void;
}) {
  const { t } = useI18n();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel={t('myListings.tabs_label')}
      contentContainerClassName="gap-2 py-1"
    >
      {MY_LISTINGS_TABS.map((candidate) => {
        const selected = candidate === tab;
        return (
          <Pressable
            key={candidate}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              onChange(candidate);
            }}
            className={`min-h-11 justify-center rounded-full border px-4 ${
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
              {t(`myListings.tab.${candidate}` as const)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/**
 * "My listings": the seller's listings by status, with Continue/Edit, sold, renew, relist (sold,
 * buyer refunded) and delete, and the number of open offers per listing (linking to the chats).
 */
export function MyListingsScreen({
  initialTab = 'all',
  onOpen,
  onView,
  onSell,
  onBack,
  onOpenOffers,
}: {
  initialTab?: MyListingsTab;
  /** Opens the wizard for a listing (continue a draft or edit). */
  onOpen: (listingId: string) => void;
  /** Opens the public product page of a live, reserved or sold listing. */
  onView?: (listing: MyListingSummary) => void;
  onSell: () => void;
  onBack?: () => void;
  /** Opens the chats (offers are answered there). */
  onOpenOffers?: () => void;
}) {
  const { t } = useI18n();
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const readError = useApiErrorReader();
  const [tab, setTab] = useState<MyListingsTab>(initialTab);
  const [notice, setNotice] = useState<{ tone: NoticeTone; message: string } | null>(null);
  const pages = useMyListingsPages(tab);
  const offerCounts = useOpenOfferCounts(true);
  const relistable = useRelistableListingIds(tab === 'all' || tab === 'sold');

  const action = useMutation({
    mutationFn: async ({ kind, id }: { kind: ServerAction; id: string; draft: boolean }) => {
      if (kind === 'mark_sold') await markListingSold(manager.client, id);
      else if (kind === 'renew') await renewListing(manager.client, id);
      else if (kind === 'relist') await relistListing(manager.client, id);
      else await deleteListing(manager.client, id);
    },
    onMutate: () => {
      setNotice(null);
    },
    onSuccess: (_result, { kind, id, draft }) => {
      setNotice({
        tone: 'success',
        message: t(kind === 'delete' && draft ? 'myListings.success.draft_deleted' : SUCCESS[kind]),
      });
      void queryClient.invalidateQueries({ queryKey: listingKeys.lists });
      void queryClient.invalidateQueries({ queryKey: listingKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: offerKeys.openCounts });
      if (kind === 'relist') void queryClient.invalidateQueries({ queryKey: orderKeys.relistable });
    },
    onError: (error) => {
      setNotice({ tone: 'error', message: readError(error).message });
    },
  });

  const confirm = (title: AppMessageKey, body: AppMessageKey, label: string, run: () => void) => {
    Alert.alert(t(title), t(body), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: label, style: 'destructive', onPress: run },
    ]);
  };

  const onAction = (listing: MyListingSummary, kind: ListingAction) => {
    const draft = listing.status === 'draft';
    switch (kind) {
      case 'open':
        onOpen(listing.id);
        return;
      case 'view':
        onView?.(listing);
        return;
      case 'renew':
        action.mutate({ kind, id: listing.id, draft });
        return;
      case 'relist':
        Alert.alert(t('listing.relist.confirm'), undefined, [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('listing.relist'),
            onPress: () => {
              action.mutate({ kind, id: listing.id, draft });
            },
          },
        ]);
        return;
      case 'mark_sold':
        confirm(
          'myListings.confirm.mark_sold_title',
          'myListings.confirm.mark_sold_body',
          t('myListings.action.mark_sold'),
          () => {
            action.mutate({ kind, id: listing.id, draft });
          },
        );
        return;
      case 'delete':
        confirm(
          draft ? 'myListings.confirm.delete_draft_title' : 'myListings.confirm.remove_title',
          draft ? 'myListings.confirm.delete_draft_body' : 'myListings.confirm.remove_body',
          draft ? t('myListings.action.delete_draft') : t('myListings.action.remove'),
          () => {
            action.mutate({ kind, id: listing.id, draft });
          },
        );
        return;
    }
  };

  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const busyId = action.isPending ? action.variables.id : null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerClassName="grow gap-3 px-4 py-4"
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
        }}
        ListHeaderComponent={
          <View className="gap-3">
            {onBack === undefined ? null : (
              <View className="flex-row">
                <Button label={t('common.back')} variant="ghost" onPress={onBack} />
              </View>
            )}
            <Heading title={t('myListings.title')} />
            <StatusTabs
              tab={tab}
              onChange={(next) => {
                setNotice(null);
                setTab(next);
              }}
            />
            {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}
          </View>
        }
        renderItem={({ item }) => (
          <ListingCard
            listing={item}
            busy={busyId === item.id}
            canView={onView !== undefined}
            openOffers={offerCounts.data?.get(item.id) ?? 0}
            relistable={relistable.data?.has(item.id) ?? false}
            {...(onOpenOffers === undefined ? {} : { onOpenOffers })}
            onAction={(kind) => {
              onAction(item, kind);
            }}
          />
        )}
        ListEmptyComponent={
          pages.isPending ? (
            <ActivityIndicator className="py-8" accessibilityLabel={t('common.loading')} />
          ) : pages.isError ? (
            <View className="gap-3 py-4">
              <Notice message={t('myListings.load_failed')} />
              <Button
                label={t('common.retry')}
                variant="secondary"
                onPress={() => {
                  void pages.refetch();
                }}
              />
            </View>
          ) : (
            <View className="items-center gap-3 py-8">
              <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
                {t(`myListings.empty.${tab}` as const)}
              </Text>
              <Button label={t('myListings.empty.cta')} onPress={onSell} />
            </View>
          )
        }
        ListFooterComponent={
          pages.hasNextPage ? (
            <Button
              label={t('myListings.load_more')}
              variant="secondary"
              loading={pages.isFetchingNextPage}
              onPress={() => {
                void pages.fetchNextPage();
              }}
            />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
