import type { PublicListing } from '@bholtav/api-client';
import {
  type ListingOfferState,
  listingIdFromSlug,
  type ListingSpec,
  listingSpecs,
} from '@bholtav/validation';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { ApproxAreaMap } from '@/components/buy/approx-area-map';
import { ListingVideo } from '@/components/buy/listing-video';
import { PhotoGallery } from '@/components/buy/photo-gallery';
import { SellerCard } from '@/components/buy/seller-card';
import { CenteredMessage } from '@/components/centered-message';
import { ReportSheet } from '@/components/moderation/report-sheet';
import { Notice } from '@/components/notice';
import { RangeSheet } from '@/components/offers/range-sheet';
import { type OpenOrder, usePurchaseFlow } from '@/components/orders/purchase-flow';
import { ApiRequestError, limitMessage, useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useBuyerLocation } from '@/lib/buy/buyer-location';
import { distanceText, formatNumber, relativeTime } from '@/lib/buy/format';
import {
  listingShareUrl,
  type ProductAction,
  productActionState,
  SIGNED_IN_ACTIONS,
  shareListing,
} from '@/lib/buy/product-actions';
import { usePublicListing } from '@/lib/buy/queries';
import { useStartConversation } from '@/lib/chat/queries';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText, timeLeftText } from '@/lib/offers/format';
import {
  useListingOfferState,
  useMarketplaceSettings,
  useStartNegotiation,
} from '@/lib/offers/queries';
import { useNow } from '@/lib/offers/use-now';
import { usePurchaseOptions } from '@/lib/orders/queries';
import { useFavoriteStatus, useRecordView, useToggleFavorite } from '@/lib/saved/queries';
import { formatPrice, localized } from '@/lib/sell/format';
import { useCategoryDetail } from '@/lib/sell/queries';

/** How long a notice under the product stays. */
const NOTICE_MS = 4000;

const ACTION_LABEL = {
  make_offer: 'product.action.make_offer',
  buy_now: 'product.action.buy_now',
  chat: 'product.action.chat',
  save: 'product.action.save',
  share: 'product.action.share',
  report: 'product.action.report',
} as const;

/** The listing ID in a product page segment: `<slug>-<id>` or a bare ID. */
export function productIdFromSegment(segment: string | undefined): string | null {
  return segment === undefined ? null : listingIdFromSlug(segment);
}

function SpecRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row gap-3 border-b border-border py-2 dark:border-border-dark">
      <Text className="w-2/5 text-sm text-text-muted dark:text-text-muted-dark">{label}</Text>
      <Text className="flex-1 text-sm text-text dark:text-text-dark">{value}</Text>
    </View>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
      {title}
    </Text>
  );
}

function useSpecText(): (spec: ListingSpec) => string {
  const { t, language } = useI18n();
  return (spec) => {
    const { value } = spec;
    switch (value.kind) {
      case 'text':
        return value.text;
      case 'options':
        return value.labels.map((label) => localized(label, language)).join(', ');
      case 'number': {
        const number = formatNumber(value.value, language);
        return value.unit === undefined ? number : `${number} ${localized(value.unit, language)}`;
      }
      case 'boolean':
        return value.value ? t('common.yes') : t('common.no');
    }
  };
}

function SecondaryAction({
  label,
  enabled,
  onPress,
  selected,
}: {
  label: string;
  enabled: boolean;
  onPress: () => void;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled, ...(selected === undefined ? {} : { selected }) }}
      disabled={!enabled}
      onPress={onPress}
      className={`min-h-11 flex-1 items-center justify-center rounded-md px-1 active:opacity-70 ${
        enabled ? '' : 'opacity-40'
      }`}
    >
      <Text className="text-sm font-medium text-primary dark:text-primary-dark">{label}</Text>
    </Pressable>
  );
}

/** The sticky bottom bar: status notice, Make offer / Buy now, then Chat / Save / Share / Report. */
function ActionBar({
  listing,
  viewerId,
  saved,
  offer,
  reservedForYou,
  onAction,
  onManageListing,
}: {
  listing: PublicListing;
  viewerId: string | null;
  /** The listing is reserved for the viewer: Buy now becomes "Complete purchase". */
  reservedForYou: boolean;
  /** The viewer has this listing in their favourites. */
  saved: boolean;
  /** Offer state for the viewer: the status lines and the Make offer button. */
  offer: OfferBarState;
  onAction: (action: ProductAction) => void;
  onManageListing: () => void;
}) {
  const { t } = useI18n();
  const state = productActionState(listing, viewerId, reservedForYou);
  const noticeLines = offer.noticeLines ?? (state.notice === null ? [] : [t(state.notice)]);
  return (
    <View
      testID="product-actions"
      className="gap-2 border-t border-border bg-surface px-4 pb-2 pt-3 dark:border-border-dark dark:bg-surface-dark"
    >
      {noticeLines.map((line, index) => (
        <Text
          key={line}
          accessibilityLiveRegion="polite"
          testID={index === 0 ? 'product-status-notice' : undefined}
          className="text-center text-sm font-medium text-text dark:text-text-dark"
        >
          {line}
        </Text>
      ))}
      {state.own ? (
        <Button label={t('product.own_listing.manage')} onPress={onManageListing} />
      ) : (
        <View className="flex-row gap-3">
          {state.primary.map(({ action, enabled }) => (
            <View key={action} className="flex-1">
              <Button
                label={
                  action === 'make_offer'
                    ? t(offer.label)
                    : reservedForYou
                      ? t('buy.complete_purchase')
                      : t(ACTION_LABEL[action])
                }
                variant={action === 'make_offer' ? 'secondary' : 'primary'}
                disabled={!enabled || (action === 'make_offer' && !offer.enabled)}
                onPress={() => {
                  onAction(action);
                }}
              />
            </View>
          ))}
        </View>
      )}
      <View className="flex-row">
        {state.secondary.map(({ action, enabled }) => (
          <SecondaryAction
            key={action}
            label={action === 'save' && saved ? t('favorites.saved') : t(ACTION_LABEL[action])}
            enabled={enabled}
            {...(action === 'save' ? { selected: saved } : {})}
            onPress={() => {
              onAction(action);
            }}
          />
        ))}
      </View>
    </View>
  );
}

/** What the action bar shows about offers (from GET /v1/listings/{id}/offer-state). */
interface OfferBarState {
  /** Replaces the status notice (reservation texts); null keeps the listing's own notice. */
  noticeLines: string[] | null;
  /** "Make an offer", or "View offer" while the viewer has an open negotiation. */
  label: AppMessageKey;
  enabled: boolean;
}

/** The reservation lines and the Make offer button, for the viewer's offer state. */
function useOfferBarState(state: ListingOfferState | undefined): OfferBarState {
  const { t, language } = useI18n();
  const reservedUntil = state?.reservedForYou === true ? state.reservationExpiresAt : null;
  const now = useNow(reservedUntil !== null);
  if (state === undefined)
    return { noticeLines: null, label: 'product.action.make_offer', enabled: true };
  const label = state.openNegotiation === null ? 'product.action.make_offer' : 'offer.view';
  if (reservedUntil !== null) {
    return {
      noticeLines: [
        t('offer.reserved.for_you', { time: deadlineText(reservedUntil, language) }),
        t('offer.reserved.time_left', { time: timeLeftText(reservedUntil, now, t) }),
        t('offer.reserved.buy_now_soon'),
      ],
      label,
      // The reserved buyer already has the deal; it continues in the chat.
      enabled: false,
    };
  }
  return {
    noticeLines: state.isReserved ? [t('offer.reserved.for_other')] : null,
    label,
    enabled: true,
  };
}

function ProductDetails({
  listing,
  onOpenProfile,
}: {
  listing: PublicListing;
  onOpenProfile?: ((userId: string) => void) | undefined;
}) {
  const { t, language } = useI18n();
  const category = useCategoryDetail(listing.categoryId);
  const specText = useSpecText();
  const specs = listingSpecs(category.data?.attributes ?? [], listing.details);
  const distance =
    listing.distanceKm === null
      ? null
      : t('product.distance', { distance: distanceText(listing.distanceKm, language, t) });

  return (
    <View className="gap-6 px-4 py-4">
      <View className="gap-2">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-2xl font-bold text-text dark:text-text-dark">
            {formatPrice(listing.pricePaise, language)}
          </Text>
          {listing.openToOffers ? (
            <Text className="rounded-full bg-background px-2 py-0.5 text-xs font-medium text-text dark:bg-background-dark dark:text-text-dark">
              {t('product.open_to_offers')}
            </Text>
          ) : null}
        </View>
        <Text
          accessibilityRole="header"
          className="text-xl font-semibold text-text dark:text-text-dark"
        >
          {listing.title}
        </Text>
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {[
            t(`listing.condition.${listing.condition}`),
            t('product.posted', { time: relativeTime(listing.publishedAt, language) }),
          ].join(' · ')}
        </Text>
      </View>

      {listing.video === null ? null : (
        <View className="gap-2">
          <SectionTitle title={t('product.video')} />
          <ListingVideo video={listing.video} />
        </View>
      )}

      <View className="gap-1">
        <SectionTitle title={t('product.details')} />
        <SpecRow
          label={t('product.condition')}
          value={t(`listing.condition.${listing.condition}`)}
        />
        {specs.map((spec) => (
          <SpecRow key={spec.key} label={localized(spec.label, language)} value={specText(spec)} />
        ))}
        {listing.purchaseYear === null ? null : (
          <SpecRow label={t('product.purchase_year')} value={String(listing.purchaseYear)} />
        )}
        {listing.reasonForSelling === null || listing.reasonForSelling.trim() === '' ? null : (
          <SpecRow label={t('product.reason_for_selling')} value={listing.reasonForSelling} />
        )}
      </View>

      <View className="gap-2">
        <SectionTitle title={t('product.description')} />
        <Text className="text-base text-text dark:text-text-dark">{listing.description}</Text>
      </View>

      <View className="gap-2">
        <SectionTitle title={t('product.location')} />
        {listing.locality === null && distance === null ? null : (
          <Text className="text-base text-text dark:text-text-dark">
            {[listing.locality, distance].filter((part) => part !== null).join(' · ')}
          </Text>
        )}
        <ApproxAreaMap location={listing.approxLocation} />
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('product.location.approx')}
        </Text>
      </View>

      <View className="gap-2">
        <SectionTitle title={t('product.seller')} />
        <SellerCard
          seller={listing.seller}
          {...(onOpenProfile === undefined ? {} : { onOpenProfile })}
        />
      </View>

      <Notice tone="info" message={t('product.safety')} />
    </View>
  );
}

/**
 * The product page (`/item/<slug>-<id>`): photos, video, price, details, approximate area and
 * the seller, with the buyer actions in a bar at the bottom. Make offer opens the offer form (a
 * price range checked with the bargaining rules) and then the chat, or "View offer" opens the chat
 * of the open negotiation; the cooldown and limits are explained. Buy now (or "Complete purchase"
 * for the reserved buyer) opens the method sheet: meet in person or Secure Pay (Step 17). Chat,
 * Save and Share work; Report opens the report sheet (reason + details, Step 19). Opening the page records a
 * view in the signed-in buyer's "Recently viewed".
 */
export function ProductScreen({
  segment,
  siteUrl,
  onBack,
  onManageListing,
  onSignIn,
  onOpenChat,
  onOpenOrder,
  onOpenProfile,
  newKey,
}: {
  /** The route segment: `<slug>-<id>` or a bare listing ID. */
  segment: string | undefined;
  /** Public website address, for shared links. */
  siteUrl: string;
  onBack: () => void;
  /** Opens "My listings" (own listing). */
  onManageListing: () => void;
  /** A signed-out viewer used an action that needs an account. */
  onSignIn: () => void;
  /** Opens a chat (after Chat started or reopened it, or after an offer). */
  onOpenChat: (conversationId: string) => void;
  /** Opens an order (after Buy now, or the viewer's open order on this listing). */
  onOpenOrder: OpenOrder;
  /** Opens the seller's public profile (from the seller card). */
  onOpenProfile?: (userId: string) => void;
  /** A new unique key (UUID) per offer or order: its `Idempotency-Key`. */
  newKey: () => string;
}) {
  const { t, language, translateCode, known } = useI18n();
  const readError = useApiErrorReader();
  const { status, user } = useAuth();
  const { location } = useBuyerLocation();
  const id = productIdFromSegment(segment);
  const listing = usePublicListing(id, location?.coordinates ?? null);
  const savedIds = useFavoriteStatus(id === null ? [] : [[id]]);
  useRecordView(
    listing.data === undefined ? null : { id: listing.data.id, sellerId: listing.data.seller.id },
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [offerSheet, setOfferSheet] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const viewerId = user?.id ?? null;
  const takesOffers =
    listing.data !== undefined &&
    listing.data.seller.id !== viewerId &&
    (listing.data.status === 'active' || listing.data.status === 'reserved');
  const offerState = useListingOfferState(id, takesOffers);
  const offerBar = useOfferBarState(takesOffers ? offerState.data : undefined);
  const settings = useMarketplaceSettings();
  const startNegotiation = useStartNegotiation(id ?? '', newKey);
  const purchaseOptions = usePurchaseOptions(id, takesOffers);
  const purchase = usePurchaseFlow({ newKey, onOpenOrder });
  const reservedForYou =
    purchaseOptions.data?.reservedForYou ?? offerState.data?.reservedForYou ?? false;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const showNotice = (message: string) => {
    setNotice(message);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setNotice(null);
    }, NOTICE_MS);
  };

  const startChat = useStartConversation();

  const toggleFavorite = useToggleFavorite({
    onError: (error) => {
      showNotice(readError(error).message);
    },
  });

  if (id === null) {
    return (
      <CenteredMessage
        message={t('listing.not_found')}
        actionLabel={t('common.back')}
        onAction={onBack}
      />
    );
  }
  if (listing.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (listing.isError) {
    const notFound = listing.error instanceof ApiRequestError && listing.error.status === 404;
    return (
      <CenteredMessage
        message={notFound ? t('listing.not_found') : readError(listing.error).message}
        actionLabel={notFound ? t('common.back') : t('common.retry')}
        onAction={
          notFound
            ? onBack
            : () => {
                void listing.refetch();
              }
        }
      />
    );
  }

  const data = listing.data;

  const share = async () => {
    try {
      await shareListing({
        text: t('product.share.text', {
          title: data.title,
          price: formatPrice(data.pricePaise, language),
        }),
        url: listingShareUrl(siteUrl, data),
      });
    } catch {
      // The share sheet could not open: nothing to undo.
    }
  };

  const makeOffer = () => {
    const state = offerState.data;
    if (state === undefined) {
      showNotice(offerState.isError ? readError(offerState.error).message : t('common.loading'));
      if (offerState.isError) void offerState.refetch();
      return;
    }
    if (state.openNegotiation !== null) {
      onOpenChat(state.openNegotiation.conversationId);
      return;
    }
    if (!state.canStart) {
      const code = state.reason ?? 'offer.not_allowed';
      const reason = translateCode(code);
      // New-account limits (Step 19) have their own text with the time; others add "Try again …".
      showNotice(
        state.retryAt === null
          ? reason
          : known(`${code}.retry`)
            ? limitMessage(code, state.retryAt, known, translateCode, language)
            : `${reason} ${t('offer.retry_at', { time: deadlineText(state.retryAt, language) })}`,
      );
      return;
    }
    if (settings.data === undefined) {
      showNotice(settings.isError ? readError(settings.error).message : t('common.loading'));
      if (settings.isError) void settings.refetch();
      return;
    }
    setNotice(null);
    setOfferError(null);
    setOfferSheet(true);
  };

  const closeOfferSheet = () => {
    setOfferSheet(false);
    setOfferError(null);
  };

  const onAction = (action: ProductAction) => {
    if (action === 'share') {
      void share();
      return;
    }
    if (SIGNED_IN_ACTIONS.has(action) && status !== 'signed-in') {
      // Today the app asks for sign-in before any browsing (root layout guards), so this is for
      // when signed-out browsing is allowed. TODO: return to this listing after signing in (the
      // sign-in flow has no return path yet).
      onSignIn();
      return;
    }
    if (action === 'save') {
      const save = !savedIds.has(data.id);
      toggleFavorite.mutate(
        { listingId: data.id, save },
        {
          onSuccess: () => {
            showNotice(save ? t('favorites.saved_toast') : t('favorites.removed_toast'));
          },
        },
      );
      return;
    }
    if (action === 'chat') {
      if (startChat.isPending) return;
      showNotice(t('chat.starting'));
      startChat.mutate(data.id, {
        onSuccess: (conversation) => {
          setNotice(null);
          onOpenChat(conversation.id);
        },
        onError: (error) => {
          showNotice(readError(error).message);
        },
      });
      return;
    }
    if (action === 'make_offer') {
      makeOffer();
      return;
    }
    if (action === 'buy_now') {
      const options = purchaseOptions.data;
      if (options === undefined) {
        showNotice(
          purchaseOptions.isError ? readError(purchaseOptions.error).message : t('common.loading'),
        );
        if (purchaseOptions.isError) void purchaseOptions.refetch();
        return;
      }
      setNotice(null);
      const reason = purchase.start(data.id, options);
      if (reason !== null) showNotice(reason);
      return;
    }
    // Report: the reason sheet (Step 19); moderators review it.
    setNotice(null);
    setReporting(true);
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      className="flex-1 bg-background dark:bg-background-dark"
    >
      <View className="flex-row px-2">
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
      <ScrollView contentContainerClassName="pb-6" testID="product-scroll">
        <PhotoGallery photos={data.photos} title={data.title} />
        <ProductDetails listing={data} onOpenProfile={onOpenProfile} />
      </ScrollView>
      {notice === null ? null : (
        <View className="px-4 pb-2">
          <Notice tone="info" message={notice} />
        </View>
      )}
      <ActionBar
        listing={data}
        viewerId={viewerId}
        saved={savedIds.has(data.id)}
        offer={offerBar}
        reservedForYou={reservedForYou}
        onAction={onAction}
        onManageListing={onManageListing}
      />
      {offerSheet && offerState.data !== undefined && settings.data !== undefined ? (
        <RangeSheet
          title={t('offer.make.title')}
          submitLabel={t('offer.make.send')}
          askingPaise={offerState.data.askingPaise}
          settings={settings.data}
          dealAccepted={false}
          backup={offerState.data.isReserved}
          showRoundsNote
          submitting={startNegotiation.isPending}
          error={offerError}
          onSubmit={(body) => {
            setOfferError(null);
            startNegotiation.mutate(body, {
              onSuccess: (negotiation) => {
                closeOfferSheet();
                showNotice(t('offer.make.sent'));
                onOpenChat(negotiation.conversationId);
              },
              onError: (error) => {
                setOfferError(readError(error).message);
              },
            });
          }}
          onClose={closeOfferSheet}
        />
      ) : null}
      {purchase.sheet}
      {reporting ? (
        <ReportSheet
          target={{ targetType: 'listing', listingId: data.id }}
          onClose={() => {
            setReporting(false);
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}
