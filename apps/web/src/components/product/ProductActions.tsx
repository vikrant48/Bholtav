'use client';

import { chatStart } from '@bholtav/api-client';
import type { ListingOfferState, MarketplaceSettings, PublicListing } from '@bholtav/validation';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import { ReportDialog } from '@/components/moderation/ReportDialog';
import { Notice } from '@/components/Notice';
import { OfferRangeDialog } from '@/components/offers/OfferRangeDialog';
import { BuySheet } from '@/components/orders/BuySheet';
import { apiError } from '@/lib/api-error';
import { LOGIN_PATH, safeNextPath, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  productActionsView,
  SIGN_IN_ACTIONS,
  type ProductAction,
} from '@/lib/browse/product-actions';
import { chatPath } from '@/lib/chat/chat';
import { recordView } from '@/lib/favorites/recently-viewed';
import { useFavorite } from '@/lib/favorites/use-saved-ids';
import { hasRetryText, type AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fetchOfferState, loadMarketplaceSettings, startNegotiation } from '@/lib/offers/offer-api';
import { momentText } from '@/lib/offers/offers';
import { useIdempotencyKeys } from '@/lib/offers/use-offer-action';
import { useBuyFlow } from '@/lib/orders/use-buy-flow';

/** How long a short notice ("Link copied", "Coming soon") stays. */
const NOTICE_MS = 4000;

export interface ProductActionsProps {
  listing: Pick<PublicListing, 'id' | 'title' | 'status'> & { sellerId: string };
  /** Absolute product page URL to share. */
  shareUrl: string;
  /** Text shared with the link (`iPhone 13 for ₹35,000 on Bhavbol`). */
  shareText: string;
}

type ShareOutcome = 'shared' | 'copied' | 'failed';

/** Native share sheet when the browser has one, otherwise copy the link. */
async function shareLink(data: {
  title: string;
  text: string;
  url: string;
}): Promise<ShareOutcome> {
  if ('share' in navigator) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      // The user closed the share sheet: nothing to report.
      if (error instanceof DOMException && error.name === 'AbortError') return 'shared';
    }
  }
  try {
    await navigator.clipboard.writeText(data.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/**
 * The product page buttons: Make offer, Buy now, Chat, Save, Share, Report. Make offer (Step 15),
 * Buy now (Step 17), Share, Save (favourites), Chat and Report (Step 19: reason + details) work
 * (signed-out users are sent to sign-in first and come back here afterwards). On the seller's
 * own listing the buyer buttons are replaced by a link to "My listings". Signed-in buyers' visits
 * are recorded in "Recently viewed".
 *
 * Make offer reads the buyer's offer state: the price range form when an offer can be made, "View
 * offer" (the chat) while one is open, or why not (cooldown / limit with the time to try again).
 * While reserved, the reserved buyer sees their reservation and others are told they can still
 * make a backup offer.
 *
 * Buy now (or "Complete purchase" for the reserved buyer) reads the purchase options and opens the
 * buy sheet: meet in person or Secure Pay (Step 17), or the buyer's open order.
 */
export function ProductActions({ listing, shareUrl, shareText }: ProductActionsProps) {
  const { t, translateCode, translateError, language } = useI18n();
  const { status, session, client } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [notice, setNotice] = useState<{
    key: AppMessageKey;
    tone: 'info' | 'error' | 'success';
  } | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<{ key: string; retryAt?: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  /** The viewer's offer state, with the viewer + listing it belongs to. */
  const [offerStateFor, setOfferStateFor] = useState<{
    key: string;
    data: ListingOfferState;
  } | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerRefusal, setOfferRefusal] = useState<{ key: string; retryAt: string | null } | null>(
    null,
  );
  const [sheet, setSheet] = useState<{
    state: ListingOfferState;
    settings: MarketplaceSettings | null;
  } | null>(null);
  const [sendBusy, setSendBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const offerKeys = useIdempotencyKeys();
  const buy = useBuyFlow(listing.id);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, NOTICE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  const viewerId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const ownListing = viewerId !== null && viewerId === listing.sellerId;
  // The buyer's offer state (reserved for them, open negotiation…), once signed in.
  const takesOffers = listing.status === 'active' || listing.status === 'reserved';
  const offerKey =
    viewerId === null || ownListing || !takesOffers ? null : `${viewerId}|${listing.id}`;
  const offerState =
    offerKey !== null && offerStateFor?.key === offerKey ? offerStateFor.data : null;
  const view = productActionsView({
    status: listing.status,
    sellerId: listing.sellerId,
    viewerId,
    reservedForViewer: offerState?.reservedForYou === true,
  });
  const favorite = useFavorite(listing.id, viewerId !== null && !ownListing);

  // Recently viewed: once per page open, signed-in buyers only, never the seller's own listing.
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (viewerId === null || ownListing) return;
    const key = `${viewerId}|${listing.id}`;
    if (recorded.current === key) return;
    recorded.current = key;
    void recordView(client, listing.id);
  }, [client, listing.id, ownListing, viewerId]);

  useEffect(() => {
    if (offerKey === null) return;
    let active = true;
    void fetchOfferState(client, listing.id).then((result) => {
      if (active && result.ok) setOfferStateFor({ key: offerKey, data: result.data });
    });
    return () => {
      active = false;
    };
  }, [client, listing.id, offerKey]);

  /** Opens the offer form, the open negotiation's chat, or says why no offer can be made. */
  const onMakeOffer = () => {
    if (offerBusy) return;
    setOfferBusy(true);
    setOfferRefusal(null);
    void Promise.all([fetchOfferState(client, listing.id), loadMarketplaceSettings(client)]).then(
      ([result, settings]) => {
        setOfferBusy(false);
        if (!result.ok) {
          setOfferRefusal({ key: result.key, retryAt: null });
          return;
        }
        if (offerKey !== null) setOfferStateFor({ key: offerKey, data: result.data });
        const open = result.data.openNegotiation;
        if (open !== null) {
          router.push(chatPath(open.conversationId));
          return;
        }
        if (!result.data.canStart) {
          setOfferRefusal({
            key: result.data.reason ?? 'offer.not_allowed',
            retryAt: result.data.retryAt,
          });
          return;
        }
        setSendError(null);
        setSheet({ state: result.data, settings });
      },
    );
  };

  const sendOffer = async (body: { minPaise: number; maxPaise: number; message?: string }) => {
    if (sendBusy) return;
    setSendBusy(true);
    setSendError(null);
    const result = await startNegotiation(
      client,
      listing.id,
      body,
      offerKeys.keyFor(`${listing.id}:${JSON.stringify(body)}`),
    );
    offerKeys.settle(result.ok ? null : result.key);
    setSendBusy(false);
    if (!result.ok) {
      if (result.retryAt !== undefined) {
        // A limit with a time to try again (new accounts, Step 19): close the form and say when.
        setSheet(null);
        setOfferRefusal({ key: result.key, retryAt: result.retryAt });
        return;
      }
      setSendError(result.key);
      return;
    }
    setSheet(null);
    setNotice({ key: 'offer.make.sent', tone: 'success' });
    router.push(chatPath(result.data.conversationId));
  };
  const onBuyNow = buy.start;
  /** Opens this buyer's chat about the listing (the API starts it the first time). */
  const onChat = () => {
    if (chatBusy) return;
    setChatBusy(true);
    setChatError(null);
    void chatStart({ client, body: { listingId: listing.id } })
      .then(({ data, error }) => {
        if (data === undefined) {
          setChatError(apiError(error));
          setChatBusy(false);
          return;
        }
        router.push(chatPath(data.id));
      })
      .catch((thrown: unknown) => {
        setChatError(apiError(thrown));
        setChatBusy(false);
      });
  };
  const onSave = () => {
    void favorite.toggle().then((outcome) => {
      if (outcome === 'saved') setNotice({ key: 'favorites.saved_toast', tone: 'success' });
      if (outcome === 'removed') setNotice({ key: 'favorites.removed_toast', tone: 'info' });
    });
  };
  const onReport = () => {
    setReporting(true);
  };

  const onShare = async () => {
    const outcome = await shareLink({ title: listing.title, text: shareText, url: shareUrl });
    if (outcome === 'copied') setNotice({ key: 'product.share.copied', tone: 'info' });
    if (outcome === 'failed') setNotice({ key: 'product.share.failed', tone: 'error' });
  };

  const handlers: Record<Exclude<ProductAction, 'share'>, () => void> = {
    make_offer: onMakeOffer,
    buy_now: onBuyNow,
    chat: onChat,
    save: onSave,
    report: onReport,
  };

  const run = (action: ProductAction) => {
    if (action === 'share') {
      void onShare();
      return;
    }
    if (SIGN_IN_ACTIONS.has(action) && viewerId === null) {
      // Back to this listing after signing in.
      const here = safeNextPath(`${pathname}${window.location.search}`);
      router.push(withNext(LOGIN_PATH, here));
      return;
    }
    handlers[action]();
  };

  const reservedForYou = offerState?.reservedForYou === true;
  const reservedUntil = reservedForYou ? offerState.reservationExpiresAt : null;
  const backupOnly = offerState !== null && offerState.isReserved && !reservedForYou;
  const hasOpenOffer = (offerState?.openNegotiation ?? null) !== null;

  return (
    <div className={styles.section}>
      {reservedUntil !== null ? (
        <Notice tone="success">
          {t('offer.reserved.for_you', { time: momentText(reservedUntil, language) })}{' '}
          {t('offer.reserved.buy_now_soon')}
        </Notice>
      ) : backupOnly ? (
        <Notice tone="info">{t('offer.reserved.for_other')}</Notice>
      ) : view.notice === null ? null : (
        <Notice tone={view.notice === 'product.sold' ? 'error' : 'info'}>{t(view.notice)}</Notice>
      )}
      {view.own ? (
        <LinkButton href="/my-listings" variant="secondary">
          {t('product.own_listing.manage')}
        </LinkButton>
      ) : null}
      <div className={styles.actions} role="group" aria-label={t('product.actions_label')}>
        {view.actions.map(({ action, disabled }) => (
          <Button
            key={action}
            variant={action === 'make_offer' || action === 'buy_now' ? 'primary' : 'secondary'}
            className={
              view.own || action === 'make_offer' || action === 'buy_now'
                ? styles.actionsWide
                : undefined
            }
            busy={
              (action === 'chat' && chatBusy) ||
              (action === 'make_offer' && offerBusy) ||
              (action === 'buy_now' && buy.busy)
            }
            disabled={
              disabled ||
              (action === 'make_offer' && reservedForYou) ||
              (action === 'save' &&
                (favorite.busy || (listing.status === 'sold' && favorite.saved === false)))
            }
            aria-pressed={action === 'save' && favorite.saved !== null ? favorite.saved : undefined}
            onClick={() => {
              run(action);
            }}
          >
            {action === 'save' && favorite.saved === true
              ? t('favorites.saved')
              : action === 'chat' && chatBusy
                ? t('chat.starting')
                : action === 'make_offer' && offerBusy
                  ? t('offer.loading_state')
                  : action === 'make_offer' && hasOpenOffer
                    ? t('offer.view')
                    : action === 'buy_now' && reservedForYou
                      ? t('buy.complete_purchase')
                      : t(`product.action.${action}`)}
          </Button>
        ))}
      </div>
      {chatError === null ? null : <Notice tone="error">{translateError(chatError)}</Notice>}
      {offerRefusal === null ? null : (
        <Notice tone="error">
          {offerRefusal.retryAt !== null && hasRetryText(offerRefusal.key) ? (
            translateError(offerRefusal)
          ) : (
            <>
              {translateCode(offerRefusal.key)}
              {offerRefusal.retryAt === null
                ? null
                : ` ${t('offer.retry_at', { time: momentText(offerRefusal.retryAt, language) })}`}
            </>
          )}
        </Notice>
      )}
      {reporting ? (
        <ReportDialog
          target={{ type: 'listing', listingId: listing.id }}
          onClose={() => {
            setReporting(false);
          }}
        />
      ) : null}
      {buy.refusal === null ? null : <Notice tone="error">{translateCode(buy.refusal)}</Notice>}
      {buy.options === null ? null : (
        <BuySheet listingId={listing.id} options={buy.options} onClose={buy.close} />
      )}
      {sheet === null ? null : (
        <OfferRangeDialog
          mode="make"
          askingPaise={sheet.state.askingPaise}
          settings={sheet.settings}
          floor={{ paise: sheet.state.minOfferPaise, percent: sheet.state.minOfferPercent }}
          backup={sheet.state.isReserved}
          busy={sendBusy}
          error={sendError}
          onSubmit={(body) => {
            void sendOffer(body);
          }}
          onClose={() => {
            if (!sendBusy) setSheet(null);
          }}
        />
      )}
      {favorite.error === null ? null : (
        <Notice tone="error">{translateCode(favorite.error)}</Notice>
      )}
      {notice === null ? null : <Notice tone={notice.tone}>{t(notice.key)}</Notice>}
    </div>
  );
}
