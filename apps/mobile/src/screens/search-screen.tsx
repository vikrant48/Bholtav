import type { CategoryTreeNode, ListingCard, ListingSearchResult } from '@bholtav/api-client';
import type { SearchSort, SupportedLanguage } from '@bholtav/validation';
import { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { FilterSheet } from '@/components/buy/filter-sheet';
import {
  BuyListingCard,
  type CardLayout,
  ListingCardSkeleton,
} from '@/components/buy/listing-card';
import { LocationButton } from '@/components/buy/location-sheet';
import { ResultsMap } from '@/components/buy/results-map';
import { SortSheet } from '@/components/buy/sort-sheet';
import { Notice } from '@/components/notice';
import {
  SavedSearchSheet,
  type SavedSearchSheetValues,
} from '@/components/saved/saved-search-sheet';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useBuyerLocation } from '@/lib/buy/buyer-location';
import { formatNumber } from '@/lib/buy/format';
import { useListingSearch } from '@/lib/buy/queries';
import {
  activeFilterCount,
  defaultSort,
  parseSearchParams,
  type RouteParams,
  type SearchState,
  toApiParams,
} from '@/lib/buy/search-state';
import { useI18n } from '@/lib/i18n/i18n-context';
import { defaultSavedSearchName, savedSearchParams } from '@/lib/saved/format';
import { useCreateSavedSearch } from '@/lib/saved/queries';
import { useCardFavorites } from '@/lib/saved/use-card-favorites';
import { localized } from '@/lib/sell/format';
import { useCategoryDetail, useCategoryTree } from '@/lib/sell/queries';
import { useThemeColors } from '@/lib/theme';

export type ResultsView = CardLayout | 'map';
const VIEWS: readonly ResultsView[] = ['grid', 'list', 'map'];

function ToolbarButton({
  label,
  onPress,
  accessibilityLabel,
  selected = false,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      className={`min-h-11 justify-center rounded-full border px-4 ${
        selected
          ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
          : 'border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark'
      }`}
    >
      <Text
        className={`text-sm font-medium ${
          selected ? 'text-on-primary dark:text-on-primary-dark' : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A category's name by slug, from the category tree (top level or sub-category). */
function categoryNameOf(
  tree: readonly CategoryTreeNode[],
  slug: string | undefined,
  language: SupportedLanguage,
): string | null {
  if (slug === undefined) return null;
  for (const node of tree) {
    if (node.slug === slug) return localized(node.name, language);
    const child = node.children.find((candidate) => candidate.slug === slug);
    if (child !== undefined) return localized(child.name, language);
  }
  return null;
}

/** The text field; a new `q` from outside (a deep link) replaces what is typed. */
function SearchInput({ q, onSubmit }: { q: string | undefined; onSubmit: (q: string) => void }) {
  const { t } = useI18n();
  const colors = useThemeColors();
  const [text, setText] = useState(q ?? '');
  const [shownQ, setShownQ] = useState(q);
  if (shownQ !== q) {
    setShownQ(q);
    setText(q ?? '');
  }
  return (
    <View className="min-h-12 flex-row items-center rounded-lg border border-border-strong bg-surface px-3 dark:border-border-strong-dark dark:bg-surface-dark">
      <TextInput
        accessibilityLabel={t('search.input.placeholder')}
        accessibilityRole="search"
        placeholder={t('search.input.placeholder')}
        placeholderTextColor={colors.textMuted}
        value={text}
        onChangeText={setText}
        returnKeyType="search"
        autoCorrect={false}
        onSubmitEditing={() => {
          onSubmit(text);
        }}
        className="min-h-12 flex-1 text-base text-text dark:text-text-dark"
      />
      {text === '' ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('search.input.clear')}
          onPress={() => {
            setText('');
            onSubmit('');
          }}
          className="min-h-11 min-w-11 items-center justify-center"
        >
          <Text className="text-lg text-text-muted dark:text-text-muted-dark">✕</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('search.input.submit')}
        onPress={() => {
          onSubmit(text);
        }}
        className="min-h-11 justify-center pl-2"
      >
        <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
          {t('search.input.submit')}
        </Text>
      </Pressable>
    </View>
  );
}

function ResultCount({ page }: { page: ListingSearchResult | undefined }) {
  const { t, language } = useI18n();
  if (page === undefined) return null;
  const count = formatNumber(page.total.value, language);
  return (
    <Text
      accessibilityLiveRegion="polite"
      className="text-sm text-text-muted dark:text-text-muted-dark"
    >
      {page.total.exact
        ? t('search.results.count', { count })
        : t('search.results.count_more', { count })}
    </Text>
  );
}

/**
 * Search results with a search box, location, filters, sort and grid / list / map views. Used by
 * the Search tab and by category browse (`categorySlug`: the category is fixed and its
 * sub-categories are shown). The search lives in the route parameters: every change goes
 * through `onParamsChange`, so links like `/search?q=…&category=…` open the same results.
 */
export function SearchScreen({
  params,
  onParamsChange,
  onOpenListing,
  categorySlug,
  onOpenCategory,
  onBack,
}: {
  params: RouteParams;
  onParamsChange: (next: SearchState) => void;
  onOpenListing: (listing: ListingCard) => void;
  categorySlug?: string;
  onOpenCategory?: (slug: string) => void;
  onBack?: () => void;
}) {
  const { t, language } = useI18n();
  const readError = useApiErrorReader();
  const { location } = useBuyerLocation();
  const parsed = useMemo(() => parseSearchParams(params), [params]);
  const state: SearchState =
    categorySlug === undefined ? parsed : { ...parsed, category: categorySlug };
  const buyerCoordinates = location?.coordinates ?? null;
  // A new object on every render is fine: TanStack Query compares query keys by value.
  const apiParams = toApiParams(state, buyerCoordinates);
  const results = useListingSearch(apiParams);
  const tree = useCategoryTree();
  const category = useCategoryDetail(categorySlug ?? null);
  const [view, setView] = useState<ResultsView>('grid');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const { status } = useAuth();
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const createSavedSearch = useCreateSavedSearch();

  const hasLocation = state.location !== undefined || buyerCoordinates !== null;
  // Without a location, "nearest" falls back to the default sort (as in toApiParams).
  const shownSort: SearchSort =
    state.sort === 'nearest' && !hasLocation ? defaultSort(state.q) : state.sort;
  const filterCount = activeFilterCount(state, categorySlug !== undefined);
  const pages = results.data?.pages;
  const items = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages]);
  const firstPage = pages?.[0];
  const favorites = useCardFavorites(pages?.map((page) => page.items.map((item) => item.id)) ?? []);

  const saveSearch = ({ name, alertsEnabled }: SavedSearchSheetValues) => {
    setSaveError(null);
    createSavedSearch.mutate(
      { name, alertsEnabled, params: savedSearchParams(state, buyerCoordinates) },
      {
        onSuccess: () => {
          setSaveOpen(false);
          Alert.alert(
            alertsEnabled ? t('savedSearches.saved') : t('savedSearches.saved_no_alerts'),
          );
        },
        onError: (error) => {
          setSaveError(readError(error).message);
        },
      },
    );
  };

  const change = (next: SearchState) => {
    onParamsChange(categorySlug === undefined ? next : { ...next, category: undefined });
  };

  const submitText = (text: string) => {
    const q = text.trim() === '' ? undefined : text.trim();
    // Keep a chosen sort; switch between the defaults (best match / newest) with the text.
    const sort = state.sort === defaultSort(state.q) ? defaultSort(q) : state.sort;
    change({ ...state, q, sort });
  };

  const loadMore = () => {
    if (results.hasNextPage && !results.isFetchingNextPage) void results.fetchNextPage();
  };

  const header = (
    <View className="gap-3 pb-3">
      {onBack === undefined ? null : (
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onBack} />
        </View>
      )}
      {category.data === undefined ? null : (
        <Text
          accessibilityRole="header"
          className="text-2xl font-bold text-text dark:text-text-dark"
        >
          {t('browse.category.title', { category: localized(category.data.name, language) })}
        </Text>
      )}
      <SearchInput q={state.q} onSubmit={submitText} />
      {category.data !== undefined &&
      category.data.children.length > 0 &&
      onOpenCategory !== undefined ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={t('browse.category.subcategories')}
          contentContainerClassName="gap-2"
        >
          {category.data.children.map((child) => (
            <ToolbarButton
              key={child.id}
              label={localized(child.name, language)}
              onPress={() => {
                onOpenCategory(child.slug);
              }}
            />
          ))}
        </ScrollView>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        <LocationButton />
        <ToolbarButton
          label={
            filterCount === 0
              ? t('search.filters.open')
              : t('search.filters.open_count', { count: filterCount })
          }
          selected={filterCount > 0}
          onPress={() => {
            setFiltersOpen(true);
          }}
        />
        <ToolbarButton
          label={t('search.sort.open', { sort: t(`search.sort.${shownSort}` as const) })}
          onPress={() => {
            setSortOpen(true);
          }}
        />
        {status === 'signed-in' ? (
          <ToolbarButton
            label={t('savedSearches.save_this_search')}
            onPress={() => {
              setSaveError(null);
              setSaveOpen(true);
            }}
          />
        ) : null}
      </ScrollView>
      <View className="flex-row items-center justify-between gap-2">
        <ResultCount page={firstPage} />
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t('search.view.label')}
          className="flex-row gap-1"
        >
          {VIEWS.map((candidate) => (
            <Pressable
              key={candidate}
              accessibilityRole="radio"
              accessibilityState={{ checked: view === candidate }}
              onPress={() => {
                setView(candidate);
              }}
              className={`min-h-11 justify-center rounded-md px-3 ${
                view === candidate ? 'bg-primary dark:bg-primary-dark' : ''
              }`}
            >
              <Text
                className={`text-sm font-medium ${
                  view === candidate
                    ? 'text-on-primary dark:text-on-primary-dark'
                    : 'text-text dark:text-text-dark'
                }`}
              >
                {t(`search.view.${candidate}` as const)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );

  const layout: CardLayout = view === 'list' ? 'list' : 'grid';

  const empty = results.isPending ? (
    <View testID="results-loading" className="gap-3">
      {[0, 1, 2].map((row) =>
        layout === 'grid' ? (
          <View key={row} className="flex-row gap-3">
            <ListingCardSkeleton layout="grid" />
            <ListingCardSkeleton layout="grid" />
          </View>
        ) : (
          <ListingCardSkeleton key={row} layout="list" />
        ),
      )}
    </View>
  ) : results.isError ? (
    <View className="gap-3 py-4">
      <Notice message={readError(results.error).message} />
      <Button
        label={t('common.retry')}
        variant="secondary"
        onPress={() => {
          void results.refetch();
        }}
      />
    </View>
  ) : (
    <View className="items-center gap-2 py-8">
      <Text className="text-center text-lg font-semibold text-text dark:text-text-dark">
        {t('search.results.empty.title')}
      </Text>
      <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
        {t('search.results.empty.body')}
      </Text>
    </View>
  );

  const footer = results.hasNextPage ? (
    <View className="pt-3">
      <Button
        label={t('search.results.load_more')}
        variant="secondary"
        loading={results.isFetchingNextPage}
        accessibilityHint={
          results.isFetchingNextPage ? t('search.results.loading_more') : undefined
        }
        onPress={loadMore}
      />
    </View>
  ) : items.length > 0 ? (
    <Text className="py-4 text-center text-sm text-text-muted dark:text-text-muted-dark">
      {t('search.results.end')}
    </Text>
  ) : undefined;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      {view === 'map' ? (
        <View className="flex-1">
          <View className="px-4 pt-4">{header}</View>
          <ResultsMap
            listings={items}
            center={state.location ?? buyerCoordinates}
            hasMore={results.hasNextPage}
            loadingMore={results.isFetchingNextPage}
            onLoadMore={loadMore}
            onOpenListing={onOpenListing}
          />
        </View>
      ) : (
        <FlatList
          key={layout}
          testID="search-results"
          data={items}
          keyExtractor={(item) => item.id}
          numColumns={layout === 'grid' ? 2 : 1}
          columnWrapperClassName={layout === 'grid' ? 'gap-3' : undefined}
          contentContainerClassName="grow gap-3 px-4 py-4"
          keyboardShouldPersistTaps="handled"
          onEndReachedThreshold={0.6}
          onEndReached={loadMore}
          ListHeaderComponent={header}
          renderItem={({ item }) => (
            <BuyListingCard
              listing={item}
              layout={layout}
              onPress={onOpenListing}
              saved={favorites.saved.has(item.id)}
              onToggleSave={favorites.onToggleSave}
            />
          )}
          ListEmptyComponent={empty}
          ListFooterComponent={footer}
        />
      )}

      <FilterSheet
        visible={filtersOpen}
        state={state}
        categoryTree={tree.data?.items ?? []}
        lockedCategory={categorySlug !== undefined}
        hasLocation={hasLocation}
        facets={firstPage?.facets ?? null}
        onApply={(next) => {
          setFiltersOpen(false);
          change(next);
        }}
        onClose={() => {
          setFiltersOpen(false);
        }}
      />
      {saveOpen ? (
        <SavedSearchSheet
          title={t('savedSearches.save_title')}
          initialName={defaultSavedSearchName(
            state,
            categoryNameOf(tree.data?.items ?? [], state.category, language),
            t,
          )}
          showAlertsSwitch
          saving={createSavedSearch.isPending}
          error={saveError}
          onSubmit={saveSearch}
          onClose={() => {
            setSaveOpen(false);
          }}
        />
      ) : null}
      <SortSheet
        visible={sortOpen}
        value={state.sort}
        hasLocation={hasLocation}
        onChange={(sort) => {
          change({ ...state, sort });
        }}
        onClose={() => {
          setSortOpen(false);
        }}
      />
    </SafeAreaView>
  );
}
