import type { SavedListing } from '@bholtav/api-client';
import { Image, Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatPrice } from '@/lib/sell/format';

/** "Reserved", "Sold" or "No longer available"; null for active listings. */
function useStatusText(listing: SavedListing): string | null {
  const { t } = useI18n();
  switch (listing.status) {
    case 'active':
      return null;
    case 'reserved':
      return t('listing.status.reserved');
    case 'sold':
      return t('listing.status.sold');
    case 'unavailable':
      return t('favorites.unavailable');
  }
}

function Cover({ listing, className }: { listing: SavedListing; className: string }) {
  return (
    <View className={`overflow-hidden bg-border dark:bg-border-dark ${className}`}>
      {listing.coverPhoto === null ? null : (
        <Image
          source={{ uri: listing.coverPhoto.url }}
          accessible={false}
          accessibilityIgnoresInvertColors
          resizeMode="cover"
          style={{ width: '100%', height: '100%' }}
        />
      )}
    </View>
  );
}

/**
 * A saved or recently viewed listing as a list row: cover, price, title, status and an optional
 * badge (e.g. "Price dropped") and action (e.g. Remove). Listings that are no longer available
 * are greyed out and cannot be opened.
 */
export function SavedListingRow({
  listing,
  onPress,
  badge,
  actionLabel,
  onAction,
}: {
  listing: SavedListing;
  onPress: (listing: SavedListing) => void;
  badge?: string | null | undefined;
  actionLabel?: string | undefined;
  onAction?: ((listing: SavedListing) => void) | undefined;
}) {
  const { language } = useI18n();
  const statusText = useStatusText(listing);
  const unavailable = listing.status === 'unavailable';
  const price = listing.pricePaise === null ? null : formatPrice(listing.pricePaise, language);
  const label = [listing.title, price, statusText, badge ?? null]
    .filter((part) => part !== null)
    .join(', ');

  return (
    <View
      testID={`saved-${listing.id}`}
      className={`flex-row items-center gap-3 rounded-lg border border-border bg-surface p-2 dark:border-border-dark dark:bg-surface-dark ${
        unavailable ? 'opacity-60' : ''
      }`}
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        accessibilityState={{ disabled: unavailable }}
        disabled={unavailable}
        onPress={() => {
          onPress(listing);
        }}
        className="flex-1 flex-row gap-3 active:opacity-80"
      >
        <Cover listing={listing} className="h-20 w-24 rounded-md" />
        <View className="flex-1 gap-1">
          {price === null ? null : (
            <Text className="text-base font-bold text-text dark:text-text-dark">{price}</Text>
          )}
          <Text numberOfLines={2} className="text-sm text-text dark:text-text-dark">
            {listing.title}
          </Text>
          {statusText === null ? null : (
            <Text className="text-xs font-medium text-text-muted dark:text-text-muted-dark">
              {statusText}
            </Text>
          )}
          {badge === null || badge === undefined ? null : (
            <Text className="self-start rounded-full bg-success px-2 py-0.5 text-xs font-medium text-on-success dark:bg-success-dark dark:text-on-success-dark">
              {badge}
            </Text>
          )}
        </View>
      </Pressable>
      {actionLabel === undefined || onAction === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${actionLabel}: ${listing.title}`}
          onPress={() => {
            onAction(listing);
          }}
          className="min-h-11 justify-center px-2 active:opacity-70"
        >
          <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
            {actionLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** A compact card for horizontal rows (home screen "Recently viewed"). */
export function SavedListingCard({
  listing,
  width,
  onPress,
}: {
  listing: SavedListing;
  width: number;
  onPress: (listing: SavedListing) => void;
}) {
  const { language } = useI18n();
  const statusText = useStatusText(listing);
  const price = listing.pricePaise === null ? null : formatPrice(listing.pricePaise, language);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[listing.title, price, statusText]
        .filter((part) => part !== null)
        .join(', ')}
      testID={`recent-${listing.id}`}
      onPress={() => {
        onPress(listing);
      }}
      style={{ width }}
      className="overflow-hidden rounded-lg border border-border bg-surface active:opacity-80 dark:border-border-dark dark:bg-surface-dark"
    >
      <View style={{ aspectRatio: 4 / 3 }}>
        <Cover listing={listing} className="h-full w-full" />
      </View>
      <View className="gap-1 p-2">
        {price === null ? null : (
          <Text className="text-base font-bold text-text dark:text-text-dark">{price}</Text>
        )}
        <Text numberOfLines={2} className="text-sm text-text dark:text-text-dark">
          {listing.title}
        </Text>
        {statusText === null ? null : (
          <Text className="text-xs text-text-muted dark:text-text-muted-dark">{statusText}</Text>
        )}
      </View>
    </Pressable>
  );
}
