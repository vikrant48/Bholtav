import type { Favorite, SavedListing } from '@bholtav/api-client';
import { useState } from 'react';
import { Notice } from '@/components/notice';
import { ListScreen } from '@/components/saved/list-screen';
import { SavedListingRow } from '@/components/saved/saved-listing';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useFavoritesPages, useToggleFavorite } from '@/lib/saved/queries';
import { formatPrice } from '@/lib/sell/format';

/**
 * Favourites: the buyer's saved items, newest first. A lower price than when saved shows
 * "Price dropped from …"; items that are no longer available are greyed out and can be removed.
 */
export function FavoritesScreen({
  onOpenListing,
  onBack,
}: {
  onOpenListing: (listing: SavedListing) => void;
  onBack?: () => void;
}) {
  const { t, language } = useI18n();
  const readError = useApiErrorReader();
  const pages = useFavoritesPages();
  const [error, setError] = useState<string | null>(null);
  const toggle = useToggleFavorite({
    onError: (cause) => {
      setError(readError(cause).message);
    },
  });

  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const removing = toggle.isPending ? toggle.variables.listingId : null;

  return (
    <ListScreen<Favorite>
      title={t('favorites.title')}
      onBack={onBack}
      headerExtra={error === null ? null : <Notice message={error} />}
      items={items.filter((item) => item.listing.id !== removing)}
      keyOf={(item) => item.listing.id}
      renderItem={(item) => (
        <SavedListingRow
          listing={item.listing}
          onPress={onOpenListing}
          badge={
            item.priceDropped
              ? t('favorites.price_dropped', {
                  price: formatPrice(item.priceAtSavePaise, language),
                })
              : null
          }
          actionLabel={t('favorites.remove')}
          onAction={(listing) => {
            setError(null);
            toggle.mutate({ listingId: listing.id, save: false });
          }}
        />
      )}
      pending={pages.isPending}
      errorMessage={pages.isError ? readError(pages.error).message : null}
      onRetry={() => {
        void pages.refetch();
      }}
      emptyTitle={t('favorites.empty.title')}
      emptyBody={t('favorites.empty.body')}
      hasMore={pages.hasNextPage}
      loadingMore={pages.isFetchingNextPage}
      onLoadMore={() => {
        void pages.fetchNextPage();
      }}
      endText={t('favorites.end')}
    />
  );
}
