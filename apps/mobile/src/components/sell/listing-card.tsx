import type { MyListingSummary } from '@bholtav/api-client';
import { Image, Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { moderationNotice } from '@/lib/moderation/format';
import { useNow } from '@/lib/offers/use-now';
import { canRenew, formatDate, formatPrice } from '@/lib/sell/format';
import { useClientSettings } from '@/lib/settings/queries';

export type ListingAction = 'view' | 'open' | 'mark_sold' | 'renew' | 'relist' | 'delete';

/**
 * The actions "My listings" offers for a listing in this status. `relistable`: a sold listing whose
 * latest order ended refunded (Step 17; the server checks the same rule).
 */
export function listingActions(
  listing: Pick<MyListingSummary, 'status' | 'expiresAt'>,
  now: number = Date.now(),
  relistable = false,
  renewWindowDays?: number,
): ListingAction[] {
  const actions: ListingAction[] = [];
  const { status } = listing;
  // Buyers can see these on the product page.
  if (status === 'active' || status === 'reserved' || status === 'sold') actions.push('view');
  if (['draft', 'rejected', 'pending_review', 'active', 'expired'].includes(status)) {
    actions.push('open');
  }
  // A reserved listing can be marked sold too (the deal was completed in person).
  if (status === 'active' || status === 'reserved') actions.push('mark_sold');
  if (canRenew(status, listing.expiresAt, now, renewWindowDays)) actions.push('renew');
  if (status === 'sold' && relistable) actions.push('relist');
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

/**
 * One row of "My listings": cover, title, price, status, views, dates, the moderation notice
 * (under review, or rejected / removed with the reason and what to change) and the actions.
 */
export function ListingCard({
  listing,
  onAction,
  busy,
  canView = false,
  openOffers = 0,
  onOpenOffers,
  relistable = false,
}: {
  listing: MyListingSummary;
  onAction: (action: ListingAction) => void;
  busy: boolean;
  /** Offer "View" (the public product page) for live, reserved and sold listings. */
  canView?: boolean;
  /** Open negotiations (offers waiting for someone's reply) on this listing. */
  openOffers?: number;
  /** Opens the chats, where offers are answered. */
  onOpenOffers?: () => void;
  /** Sold, and the buyer was refunded: the listing can be put on sale again. */
  relistable?: boolean;
}) {
  const { t, translateCode, known, language } = useI18n();
  const moderation = moderationNotice(listing.moderation, { t, translateCode, known });
  // The time the card was shown: enough for "renew" (offered near the end of the listing's time).
  const now = useNow(false);
  const renewWindowDays = useClientSettings().data?.listingRenewWindowDays;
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
          {openOffers > 0 ? (
            <Pressable
              accessibilityRole="link"
              accessibilityHint={t('myListings.card.offers_open')}
              disabled={onOpenOffers === undefined}
              onPress={onOpenOffers}
              className="min-h-11 justify-center self-start active:opacity-70"
              testID={`listing-offers-${listing.id}`}
            >
              <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
                {openOffers === 1
                  ? t('myListings.card.offers_one')
                  : t('myListings.card.offers', { count: openOffers })}
              </Text>
            </Pressable>
          ) : null}
          <Text className="text-xs text-text-muted dark:text-text-muted-dark">
            {dates.join(' · ')}
          </Text>
        </View>
      </View>
      {moderation === null ? null : (
        <View testID={`listing-moderation-${listing.id}`} className="gap-1">
          <Text
            className={`text-sm font-semibold ${
              moderation.tone === 'error'
                ? 'text-danger dark:text-danger-dark'
                : 'text-text dark:text-text-dark'
            }`}
          >
            {moderation.title}
          </Text>
          {moderation.body === null ? null : (
            <Text className="text-sm text-text-muted dark:text-text-muted-dark">
              {moderation.body}
            </Text>
          )}
        </View>
      )}
      {listing.status === 'sold' && relistable ? (
        <Text className="text-sm text-text dark:text-text-dark">{t('listing.relist.hint')}</Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {listingActions(listing, now, relistable, renewWindowDays).map((action) => {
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
                    listing.status === 'rejected'
                      ? t('moderation.rejected.cta')
                      : listing.status === 'draft'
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
            case 'relist':
              return (
                <ActionButton
                  key={action}
                  label={t('listing.relist')}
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
