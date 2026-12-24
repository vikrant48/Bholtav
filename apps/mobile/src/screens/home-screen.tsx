import type { CategoryTreeNode, HomeFeed, ListingCard, SavedListing } from '@bholtav/api-client';
import type { HomeFeedSectionId } from '@bholtav/validation';
import { useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { BuyListingCard, ListingCardSkeleton, SkeletonBlock } from '@/components/buy/listing-card';
import { LocationButton } from '@/components/buy/location-sheet';
import { Notice } from '@/components/notice';
import { AlertsButton } from '@/components/saved/alerts-button';
import { SavedListingCard } from '@/components/saved/saved-listing';
import { useAuth } from '@/lib/auth/auth-context';
import { useApiErrorReader } from '@/lib/api-error';
import { useBuyerLocation } from '@/lib/buy/buyer-location';
import { useHomeFeed } from '@/lib/buy/queries';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useRecentlyViewed } from '@/lib/saved/queries';
import { useCardFavorites } from '@/lib/saved/use-card-favorites';
import { localized } from '@/lib/sell/format';
import { useCategoryTree } from '@/lib/sell/queries';
import { useThemeColors } from '@/lib/theme';

/** Side padding of the rows (px-4) and the gap between cards (gap-3). */
const ROW_PADDING = 16;
const CARD_GAP = 12;
const MAX_CARD_WIDTH = 220;

/** Two whole cards fit on a phone screen, with the row padding on both sides. */
function useCardWidth(): number {
  const { width } = useWindowDimensions();
  return Math.min(MAX_CARD_WIDTH, Math.floor((width - ROW_PADDING * 2 - CARD_GAP) / 2));
}

const SECTION_TITLE = {
  near_you: 'browse.home.near_you',
  recommended: 'browse.home.recommended',
  new: 'browse.home.new',
} as const;

/** Search parameters behind each section's "See all". */
const SEE_ALL: Readonly<Record<HomeFeedSectionId, Record<string, string>>> = {
  near_you: { sort: 'nearest' },
  recommended: {},
  new: { sort: 'newest' },
};

function SectionHeader({
  title,
  onSeeAll,
}: {
  title: string;
  onSeeAll?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  return (
    <View className="flex-row items-center justify-between px-4">
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {title}
      </Text>
      {onSeeAll === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('common.see_all')}: ${title}`}
          onPress={onSeeAll}
          className="min-h-11 justify-center px-2"
        >
          <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
            {t('common.see_all')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function CategoryChips({
  categories,
  onOpen,
}: {
  categories: readonly CategoryTreeNode[];
  onOpen: (slug: string) => void;
}) {
  const { language } = useI18n();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-2 px-4"
    >
      {categories.map((category) => (
        <Pressable
          key={category.id}
          accessibilityRole="link"
          onPress={() => {
            onOpen(category.slug);
          }}
          className="min-h-11 justify-center rounded-full border border-border-strong bg-surface px-4 dark:border-border-strong-dark dark:bg-surface-dark"
        >
          <Text className="text-sm font-medium text-text dark:text-text-dark">
            {localized(category.name, language)}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function SkeletonRow() {
  const cardWidth = useCardWidth();
  return (
    <View className="gap-3">
      <SkeletonBlock className="mx-4 h-5 w-40" />
      <View className="flex-row gap-3 overflow-hidden px-4">
        {[0, 1, 2].map((n) => (
          <ListingCardSkeleton key={n} layout="grid" width={cardWidth} />
        ))}
      </View>
    </View>
  );
}

/** The signed-in buyer's recently viewed listings (hidden while empty). */
function RecentlyViewedRow({
  onOpenListing,
  onSeeAll,
}: {
  onOpenListing: (listing: SavedListing) => void;
  onSeeAll: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const recent = useRecentlyViewed();
  const cardWidth = useCardWidth();
  const items = recent.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <View testID="section-recently-viewed" className="gap-3">
      <SectionHeader title={t('recentlyViewed.title')} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={items}
        keyExtractor={(item) => item.listing.id}
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-3 px-4"
        renderItem={({ item }) => (
          <SavedListingCard listing={item.listing} width={cardWidth} onPress={onOpenListing} />
        )}
      />
    </View>
  );
}

function FeedSections({
  feed,
  onOpenListing,
  onSeeAll,
}: {
  feed: HomeFeed;
  onOpenListing: (listing: ListingCard) => void;
  onSeeAll: (params: Record<string, string>) => void;
}) {
  const { t } = useI18n();
  const cardWidth = useCardWidth();
  const sections = feed.sections.filter((section) => section.items.length > 0);
  const favorites = useCardFavorites(
    sections.map((section) => section.items.map((item) => item.id)),
  );
  if (sections.length === 0) {
    return (
      <Text className="px-4 py-8 text-center text-base text-text-muted dark:text-text-muted-dark">
        {t('browse.home.empty')}
      </Text>
    );
  }
  return (
    <>
      {sections.map((section) => (
        <View key={section.id} testID={`section-${section.id}`} className="gap-3">
          <SectionHeader
            title={t(SECTION_TITLE[section.id])}
            onSeeAll={() => {
              onSeeAll(SEE_ALL[section.id]);
            }}
          />
          <FlatList
            horizontal
            data={section.items}
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-3 px-4"
            renderItem={({ item }) => (
              <BuyListingCard
                listing={item}
                layout="grid"
                width={cardWidth}
                onPress={onOpenListing}
                saved={favorites.saved.has(item.id)}
                onToggleSave={favorites.onToggleSave}
              />
            )}
          />
        </View>
      ))}
    </>
  );
}

/**
 * Home tab: location, alerts, a search bar, top-level categories, recently viewed (signed in)
 * and the feed (near you, recommended, just listed). Pull down to refresh.
 */
export function HomeScreen({
  onSearch,
  onOpenCategory,
  onOpenListing,
  onOpenAlerts,
  onOpenRecentlyViewed,
}: {
  /** Opens the Search tab, with optional search parameters. */
  onSearch: (params?: Record<string, string>) => void;
  onOpenCategory: (slug: string) => void;
  onOpenListing: (listing: Pick<ListingCard, 'id' | 'title'>) => void;
  onOpenAlerts?: () => void;
  onOpenRecentlyViewed?: () => void;
}) {
  const { status } = useAuth();
  const signedIn = status === 'signed-in';
  const { t } = useI18n();
  const colors = useThemeColors();
  const readError = useApiErrorReader();
  const { location } = useBuyerLocation();
  const feed = useHomeFeed(location?.coordinates ?? null);
  const categories = useCategoryTree();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([feed.refetch(), categories.refetch()]);
    setRefreshing(false);
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <ScrollView
        contentContainerClassName="gap-6 pb-8 pt-4"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.primary}
            colors={[colors.primary]}
            onRefresh={() => {
              void refresh();
            }}
          />
        }
      >
        <View className="gap-3 px-4">
          <View className="flex-row items-center justify-between gap-3">
            <Text
              accessibilityRole="header"
              className="text-3xl font-bold text-text dark:text-text-dark"
            >
              {t('app.name')}
            </Text>
            <View className="flex-row items-center gap-2">
              {signedIn && onOpenAlerts !== undefined ? (
                <AlertsButton onPress={onOpenAlerts} />
              ) : null}
              <LocationButton />
            </View>
          </View>
          <Pressable
            accessibilityRole="search"
            accessibilityLabel={t('search.input.placeholder')}
            onPress={() => {
              onSearch();
            }}
            className="min-h-12 justify-center rounded-lg border border-border-strong bg-surface px-4 dark:border-border-strong-dark dark:bg-surface-dark"
          >
            <Text className="text-base text-text-muted dark:text-text-muted-dark">
              {t('search.input.placeholder')}
            </Text>
          </Pressable>
        </View>

        <View className="gap-3">
          <SectionHeader title={t('browse.home.categories')} />
          {categories.data === undefined ? (
            <View className="flex-row gap-2 px-4">
              {[0, 1, 2, 3].map((n) => (
                <SkeletonBlock key={n} className="h-11 w-24 rounded-full" />
              ))}
            </View>
          ) : (
            <CategoryChips categories={categories.data.items} onOpen={onOpenCategory} />
          )}
        </View>

        {signedIn ? (
          <RecentlyViewedRow onOpenListing={onOpenListing} onSeeAll={onOpenRecentlyViewed} />
        ) : null}

        {feed.isPending ? (
          <View testID="feed-loading" className="gap-6">
            <SkeletonRow />
            <SkeletonRow />
          </View>
        ) : feed.isError ? (
          <View className="gap-3 px-4">
            <Notice message={readError(feed.error).message} />
            <Button
              label={t('common.retry')}
              variant="secondary"
              onPress={() => {
                void feed.refetch();
              }}
            />
          </View>
        ) : (
          <FeedSections feed={feed.data} onOpenListing={onOpenListing} onSeeAll={onSearch} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
