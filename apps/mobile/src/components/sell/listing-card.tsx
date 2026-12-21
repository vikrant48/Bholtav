import type { MyListingSummary } from '@bholtav/api-client';
import { Image, Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { canRenew, formatDate, formatPrice } from '@/lib/sell/format';

export type ListingAction = 'view' | 'open' | 'mark_sold' | 'renew' | 'delete';

/** The actions "My listings" offers for a listing in this status. */
export function listingActions(
  listing: Pick<MyListingSummary, 'status' | 'expiresAt'>,
  now: number = Date.now(),
): ListingAction[] {
  const actions: ListingAction[] = [];
  const { status } = listing;
  // Buyers can see these on the product page.
  if (status === 'active' || status === 'reserved' || status === 'sold') actions.push('view');
  if (['draft', 'rejected', 'pending_review', 'active', 'expired'].includes(status)) {
    actions.push('open');
  }
  if (status === 'active') actions.push('mark_sold');
  if (canRenew(status, listing.expiresAt, now)) actions.push('renew');
  if (status !== 'reserved' && status !== 'archived') actions.push('delete');
  return actions;
}

function ActionButton({
  label,
  onPress,
  danger = false,
  disabled,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 justify-center rounded-md border px-3 ${
        danger
          ? 'border-danger dark:border-danger-dark'
          : 'border-border-strong dark:border-border-strong-dark'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      <Text
        className={`text-sm font-medium ${
          danger ? 'text-danger dark:text-danger-dark' : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** One row of "My listings": cover, title, price, status, views, dates and the actions. */
export function ListingCard({
  listing,
  onAction,
  busy,
  canView = false,
}: {
  listing: MyListingSummary;
  onAction: (action: ListingAction) => void;
  busy: boolean;
  /** Offer "View" (the public product page) for live, reserved and sold listings. */
  canView?: boolean;
}) {
  const { t, translateCode, language } = useI18n();
  const title = listing.title ?? t('myListings.card.untitled');
  const dates: string[] = [];
  if (listing.status === 'expired' && listing.expiresAt !== null) {
    dates.push(t('myListings.card.expired_on', { date: formatDate(listing.expiresAt, language) }));
  } else if (listing.publishedAt !== null) {
    dates.push(t('myListings.card.published', { date: formatDate(listing.publishedAt, language) }));
    if (listing.status === 'active' && listing.expiresAt !== null) {
      dates.push(t('myListings.card.expires', { date: formatDate(listing.expiresAt, language) }));
    }
  } else {
    dates.push(t('myListings.card.edited', { date: formatDate(listing.updatedAt, language) }));
  }
  const views =
    listing.viewCount === 1
      ? t('myListings.card.views_one')
      : t('myListings.card.views', { count: listing.viewCount });

  return (
    <View
      testID={`listing-${listing.id}`}
      className="gap-3 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark"
    >
      <View className="flex-row gap-3">
        <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-md bg-border dark:bg-border-dark">
          {listing.coverPhotoUrl === null ? (
            <Text className="text-center text-xs text-text-muted dark:text-text-muted-dark">
              {t('myListings.card.no_photo')}
            </Text>
          ) : (
            <Image
              source={{ uri: listing.coverPhotoUrl }}
              accessible={false}
              accessibilityIgnoresInvertColors
              className="h-full w-full"
              resizeMode="cover"
            />
          )}
        </View>
        <View className="flex-1 gap-1">
          <Text numberOfLines={2} className="text-base font-semibold text-text dark:text-text-dark">
            {title}
          </Text>
          <Text className="text-base text-text dark:text-text-dark">
            {listing.pricePaise === null
              ? t('myListings.card.no_price')
              : formatPrice(listing.pricePaise, language)}
          </Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="rounded-full bg-background px-2 py-0.5 text-xs font-medium text-text dark:bg-background-dark dark:text-text-dark">
              {translateCode(`listing.status.${listing.status}`)}
            </Text>
            <Text className="text-xs text-text-muted dark:text-text-muted-dark">{views}</Text>
          </View>
          <Text className="text-xs text-text-muted dark:text-text-muted-dark">
            {dates.join(' · ')}
          </Text>
        </View>
      </View>
      {listing.status === 'rejected' && listing.rejectionReason !== null ? (
        <Text className="text-sm text-danger dark:text-danger-dark">
          {t('myListings.card.rejected_reason', {
            reason: translateCode(listing.rejectionReason),
          })}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {listingActions(listing).map((action) => {
          switch (action) {
            case 'view':
              return canView ? (
                <ActionButton
                  key={action}
                  label={t('myListings.action.view')}
                  disabled={busy}
                  onPress={() => {
                    onAction(action);
                  }}
                />
              ) : null;
            case 'open':
              return (
                <ActionButton
                  key={action}
                  label={
                    listing.status === 'draft' || listing.status === 'rejected'
                      ? t('myListings.action.continue')
                      : t('myListings.action.edit')
                  }
                  disabled={busy}
                  onPress={() => {
                    onAction(action);
                  }}
                />
              );
            case 'mark_sold':
              return (
                <ActionButton
                  key={action}
                  label={t('myListings.action.mark_sold')}
                  disabled={busy}
                  onPress={() => {
                    onAction(action);
                  }}
                />
              );
            case 'renew':
              return (
                <ActionButton
                  key={action}
                  label={t('myListings.action.renew')}
                  disabled={busy}
                  onPress={() => {
                    onAction(action);
                  }}
                />
              );
            case 'delete':
              return (
                <ActionButton
                  key={action}
                  label={
                    listing.status === 'draft'
                      ? t('myListings.action.delete_draft')
                      : t('myListings.action.remove')
                  }
                  danger
                  disabled={busy}
                  onPress={() => {
                    onAction(action);
                  }}
                />
              );
          }
        })}
      </View>
    </View>
  );
}
