'use client';

import type { PublicListing } from '@bholtav/validation';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { LOGIN_PATH, safeNextPath, withNext } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  productActionsView,
  SIGN_IN_ACTIONS,
  type ProductAction,
} from '@/lib/browse/product-actions';
import { recordView } from '@/lib/favorites/recently-viewed';
import { useFavorite } from '@/lib/favorites/use-saved-ids';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** How long a short notice ("Link copied", "Coming soon") stays. */
const NOTICE_MS = 4000;

export interface ProductActionsProps {
  listing: Pick<PublicListing, 'id' | 'title' | 'status'> & { sellerId: string };
  /** Absolute product page URL to share. */
  shareUrl: string;
  /** Text shared with the link (`iPhone 13 for ₹35,000 on Bholtav`). */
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
 * The product page buttons: Make offer, Buy now, Chat, Save, Share, Report. Share and Save
 * (favourites) work now; the others arrive with their steps and show "coming soon" (signed-out
 * users are sent to sign-in first and come back here afterwards). On the seller's own listing the
 * buyer buttons are replaced by a link to "My listings". Signed-in buyers' visits are recorded in
 * "Recently viewed".
 */
export function ProductActions({ listing, shareUrl, shareText }: ProductActionsProps) {
  const { t, translateCode } = useI18n();
  const { status, session, client } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [notice, setNotice] = useState<{
    key: AppMessageKey;
    tone: 'info' | 'error' | 'success';
  } | null>(null);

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
  const view = productActionsView({ status: listing.status, sellerId: listing.sellerId, viewerId });
  const ownListing = viewerId !== null && viewerId === listing.sellerId;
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

  const comingSoon = () => {
    setNotice({ key: 'product.action.coming_soon', tone: 'info' });
  };

  // TODO(Step 15): open the offer form (price range) and create the offer.
  const onMakeOffer = comingSoon;
  // TODO(Step 17): start the purchase (meet in person or Secure Pay checkout).
  const onBuyNow = comingSoon;
  // TODO(Step 14): open (or start) the chat with the seller about this listing.
  const onChat = comingSoon;
  const onSave = () => {
    void favorite.toggle().then((outcome) => {
      if (outcome === 'saved') setNotice({ key: 'favorites.saved_toast', tone: 'success' });
      if (outcome === 'removed') setNotice({ key: 'favorites.removed_toast', tone: 'info' });
    });
  };
  // TODO(Step 19): open the report form (reason + details) for this listing.
  const onReport = comingSoon;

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

  return (
    <div className={styles.section}>
      {view.notice === null ? null : (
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
            disabled={
              disabled ||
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
              : t(`product.action.${action}`)}
          </Button>
        ))}
      </div>
      {favorite.error === null ? null : (
        <Notice tone="error">{translateCode(favorite.error)}</Notice>
      )}
      {notice === null ? null : <Notice tone={notice.tone}>{t(notice.key)}</Notice>}
    </div>
  );
}
