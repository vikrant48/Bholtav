import type { ListingCard } from '@bholtav/api-client';
import { Image, Pressable, Text, View } from 'react-native';
import { FavoriteButton } from '@/components/saved/favorite-button';
import { distanceText, relativeTime } from '@/lib/buy/format';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatPrice } from '@/lib/sell/format';

export type CardLayout = 'grid' | 'list';

/** Cover photos are shown 4:3 (photos are cropped to fit, never stretched). */
const COVER_RATIO = 4 / 3;

function Badge({ label }: { label: string }) {
  return (
    <Text className="rounded-full bg-background px-2 py-0.5 text-xs font-medium text-text dark:bg-background-dark dark:text-text-dark">
      {label}
    </Text>
  );
}

function Cover({ listing, className }: { listing: ListingCard; className: string }) {
  const { t } = useI18n();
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
      {listing.hasVideo ? (
        <View className="absolute bottom-1 left-1 rounded-md bg-black/60 px-1.5 py-0.5">
          <Text className="text-xs font-medium text-white">{t('listing.card.has_video')}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * One listing in buy lists: cover photo, price, title, area + distance, badges and when it was
 * posted. Grid cards stack the photo above the text; list cards put it on the left.
 */
export function BuyListingCard({
  listing,
  layout,
  onPress,
  width,
  now,
  saved,
  onToggleSave,
}: {
  listing: ListingCard;
  layout: CardLayout;
  onPress: (listing: ListingCard) => void;
  /** Fixed width (horizontal rows); grid cards otherwise fill their column. */
  width?: number;
  now?: number;
  /** Whether the viewer saved it; with `onToggleSave`, a heart shows (signed-in viewers). */
  saved?: boolean | undefined;
  onToggleSave?: ((listing: ListingCard, save: boolean) => void) | undefined;
}) {
  const { t, language } = useI18n();
  const price = formatPrice(listing.pricePaise, language);
  const distance =
    listing.distanceKm === null
      ? null
      : t('listing.card.distance', { distance: distanceText(listing.distanceKm, language, t) });
  const place = [listing.locality, distance].filter((part) => part !== null).join(' · ');
  const posted = relativeTime(listing.publishedAt, language, now);
  const label = [listing.title, price, place, posted].filter((part) => part !== '').join(', ');
  const heart =
    onToggleSave === undefined ? null : (
      <View className="absolute right-1 top-1">
        <FavoriteButton
          title={listing.title}
          saved={saved === true}
          onToggle={() => {
            onToggleSave(listing, saved !== true);
          }}
        />
      </View>
    );

  const details = (
    <View className="gap-1">
      <Text className="text-base font-bold text-text dark:text-text-dark">{price}</Text>
      <Text numberOfLines={2} className="text-sm text-text dark:text-text-dark">
        {listing.title}
      </Text>
      {place === '' ? null : (
        <Text numberOfLines={1} className="text-xs text-text-muted dark:text-text-muted-dark">
          {place}
        </Text>
      )}
      <View className="flex-row flex-wrap items-center gap-1">
        {listing.sellerVerified ? <Badge label={t('listing.card.verified')} /> : null}
        {listing.openToOffers ? <Badge label={t('listing.card.open_to_offers')} /> : null}
      </View>
      <Text className="text-xs text-text-muted dark:text-text-muted-dark">{posted}</Text>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      testID={`card-${listing.id}`}
      onPress={() => {
        onPress(listing);
      }}
      style={width === undefined ? undefined : { width }}
      className={`overflow-hidden rounded-lg border border-border bg-surface active:opacity-80 dark:border-border-dark dark:bg-surface-dark ${
        layout === 'list' ? 'flex-row gap-3 p-2' : 'flex-1'
      }`}
    >
      {layout === 'list' ? (
        <>
          <View>
            <Cover listing={listing} className="h-24 w-32 rounded-md" />
            {heart}
          </View>
          <View className="flex-1">{details}</View>
        </>
      ) : (
        <>
          <View style={{ aspectRatio: COVER_RATIO }}>
            <Cover listing={listing} className="h-full w-full" />
            {heart}
          </View>
          <View className="p-2">{details}</View>
        </>
      )}
    </Pressable>
  );
}

/** A grey block standing in for content that is loading. */
export function SkeletonBlock({ className }: { className: string }) {
  return <View className={`rounded-md bg-border dark:bg-border-dark ${className}`} />;
}

/** A listing card placeholder while results load. */
export function ListingCardSkeleton({ layout, width }: { layout: CardLayout; width?: number }) {
  return (
    <View
      testID="listing-skeleton"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={width === undefined ? undefined : { width }}
      className={`overflow-hidden rounded-lg border border-border bg-surface opacity-70 dark:border-border-dark dark:bg-surface-dark ${
        layout === 'list' ? 'flex-row gap-3 p-2' : 'flex-1'
      }`}
    >
      {layout === 'list' ? (
        <SkeletonBlock className="h-24 w-32" />
      ) : (
        <View style={{ aspectRatio: COVER_RATIO }} className="bg-border dark:bg-border-dark" />
      )}
      <View className={`gap-2 ${layout === 'list' ? 'flex-1' : 'p-2'}`}>
        <SkeletonBlock className="h-4 w-20" />
        <SkeletonBlock className="h-3 w-full" />
        <SkeletonBlock className="h-3 w-2/3" />
      </View>
    </View>
  );
}
