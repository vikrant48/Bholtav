'use client';

import {
  listingsDelete,
  listingsMarkSold,
  listingsRenew,
  myListingsList,
  type Client,
  type ListingStatus,
  type MyListingSummary,
} from '@bholtav/api-client';
import { listingPath, PUBLIC_LISTING_STATUSES } from '@bholtav/validation';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Notice } from '@/components/Notice';
import styles from '@/components/sell/Sell.module.css';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fetchOpenSellerNegotiations } from '@/lib/offers/offer-api';
import { countOpenOffersByListing } from '@/lib/offers/offers';
import { fetchRefundedListingIds, relistListing } from '@/lib/orders/order-api';
import { formatDate, formatPrice } from '@/lib/sell/format';
import {
  MY_LISTING_TABS,
  myListingActions,
  myListingsHref,
  wizardHref,
  type MyListingAction,
  type MyListingTab,
} from '@/lib/sell/my-listings';

/** Listings per page. */
const PAGE_SIZE = 20;

/** Listings buyers can open (active, reserved, sold) have a product page. */
function isPublicStatus(status: ListingStatus): boolean {
  return (PUBLIC_LISTING_STATUSES as readonly string[]).includes(status);
}

type PageResult =
  | { ok: true; items: readonly MyListingSummary[]; nextCursor: string | null }
  | { ok: false; key: string };

async function fetchPage(
  client: Client,
  tab: MyListingTab,
  cursor: string | null,
): Promise<PageResult> {
  try {
    const { data, error } = await myListingsList({
      client,
      query: {
        limit: String(PAGE_SIZE),
        ...(tab === 'all' ? {} : { status: tab }),
        ...(cursor === null ? {} : { cursor }),
      },
    });
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, items: data.items, nextCursor: data.nextCursor };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | {
      status: 'ready';
      items: readonly MyListingSummary[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError: string | null;
    };

/** An action waiting for the seller's confirmation (`relist`: sold, but the buyer was refunded). */
interface Pending {
  action: Extract<MyListingAction, 'mark_sold' | 'delete_draft' | 'remove'> | 'relist';
  listing: MyListingSummary;
}

const CONFIRM_TEXT: Record<
  Pending['action'],
  { title: AppMessageKey; body: AppMessageKey; confirm: AppMessageKey; done: AppMessageKey }
> = {
  mark_sold: {
    title: 'myListings.confirm.mark_sold_title',
    body: 'myListings.confirm.mark_sold_body',
    confirm: 'myListings.action.mark_sold',
    done: 'myListings.success.marked_sold',
  },
  delete_draft: {
    title: 'myListings.confirm.delete_draft_title',
    body: 'myListings.confirm.delete_draft_body',
    confirm: 'myListings.action.delete_draft',
    done: 'myListings.success.draft_deleted',
  },
  remove: {
    title: 'myListings.confirm.remove_title',
    body: 'myListings.confirm.remove_body',
    confirm: 'myListings.action.remove',
    done: 'myListings.success.removed',
  },
  relist: {
    title: 'listing.relist.confirm',
    body: 'listing.relist.hint',
    confirm: 'listing.relist',
    done: 'listing.relisted',
  },
};

const BADGE_TONE: Partial<Record<ListingStatus, string | undefined>> = {
  active: styles.badgeSuccess,
  pending_review: styles.badgeInfo,
  reserved: styles.badgeWarning,
  rejected: styles.badgeDanger,
};

export interface MyListingsScreenProps {
  initialTab: MyListingTab;
  /** Clock for "renew" (tests). */
  now?: () => Date;
}

/** "My listings": the seller's listings by status, with the actions each status allows. */
export function MyListingsScreen({ initialTab, now = () => new Date() }: MyListingsScreenProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const id = useId();
  const [tab, setTab] = useState<MyListingTab>(initialTab);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<AppMessageKey | null>(null);
  const tabRefs = useRef(new Map<MyListingTab, HTMLButtonElement>());
  /** Open offers per listing (Step 15); empty until loaded or when loading fails. */
  const [offerCounts, setOfferCounts] = useState<ReadonlyMap<string, number>>(new Map());
  /** Sold listings whose order ended refunded: they can be relisted (Step 17). */
  const [refunded, setRefunded] = useState<ReadonlySet<string>>(new Set());
  const hasSold = list.status === 'ready' && list.items.some((item) => item.status === 'sold');

  useEffect(() => {
    if (!hasSold) return;
    let active = true;
    void fetchRefundedListingIds(client).then((ids) => {
      if (active) setRefunded(ids);
    });
    return () => {
      active = false;
    };
  }, [client, hasSold, reload]);

  useEffect(() => {
    let active = true;
    void fetchOpenSellerNegotiations(client).then((result) => {
      if (active && result.ok) setOfferCounts(countOpenOffersByListing(result.data));
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  useEffect(() => {
    let active = true;
    void fetchPage(client, tab, null).then((result) => {
      if (!active) return;
      setList(
        result.ok
          ? {
              status: 'ready',
              items: result.items,
              nextCursor: result.nextCursor,
              loadingMore: false,
              moreError: null,
            }
          : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, tab, reload]);

  const refresh = () => {
    setList({ status: 'loading' });
    setReload((value) => value + 1);
  };

  const chooseTab = (next: MyListingTab) => {
    if (next === tab) return;
    setTab(next);
    setList({ status: 'loading' });
    setSuccess(null);
    router.replace(myListingsHref(next), { scroll: false });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = MY_LISTING_TABS.indexOf(tab);
    const target =
      event.key === 'ArrowRight'
        ? MY_LISTING_TABS[(index + 1) % MY_LISTING_TABS.length]
        : event.key === 'ArrowLeft'
          ? MY_LISTING_TABS[(index - 1 + MY_LISTING_TABS.length) % MY_LISTING_TABS.length]
          : event.key === 'Home'
            ? MY_LISTING_TABS[0]
            : event.key === 'End'
              ? MY_LISTING_TABS[MY_LISTING_TABS.length - 1]
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    chooseTab(target);
    tabRefs.current.get(target)?.focus();
  };

  const loadMore = async () => {
    if (list.status !== 'ready' || list.nextCursor === null) return;
    setList({ ...list, loadingMore: true, moreError: null });
    const result = await fetchPage(client, tab, list.nextCursor);
    setList((current) => {
      if (current.status !== 'ready') return current;
      return result.ok
        ? {
            ...current,
            items: [...current.items, ...result.items],
            nextCursor: result.nextCursor,
            loadingMore: false,
          }
        : { ...current, loadingMore: false, moreError: result.key };
    });
  };

  const run = async (
    listing: MyListingSummary,
    action: 'mark_sold' | 'renew' | 'delete_draft' | 'remove' | 'relist',
  ) => {
    setBusy(listing.id);
    setActionError(null);
    setSuccess(null);
    if (action === 'relist') {
      const result = await relistListing(client, listing.id);
      setBusy(null);
      if (!result.ok) {
        setActionError(result.key);
        return;
      }
      setPending(null);
      setSuccess(CONFIRM_TEXT.relist.done);
      refresh();
      return;
    }
    try {
      const path = { id: listing.id };
      const { error, response } =
        action === 'mark_sold'
          ? await listingsMarkSold({ client, path })
          : action === 'renew'
            ? await listingsRenew({ client, path })
            : await listingsDelete({ client, path });
      if (response?.ok === true) {
        setPending(null);
        setSuccess(action === 'renew' ? 'myListings.success.renewed' : CONFIRM_TEXT[action].done);
        refresh();
        return;
      }
      setActionError(apiError(error).key);
    } catch (thrown) {
      setActionError(apiError(thrown).key);
    } finally {
      setBusy(null);
    }
  };

  const dateLine = (listing: MyListingSummary): string | null => {
    const date = (iso: string) => formatDate(iso, language);
    switch (listing.status) {
      case 'active':
        return [
          listing.publishedAt === null
            ? null
            : t('myListings.card.published', { date: date(listing.publishedAt) }),
          listing.expiresAt === null
            ? null
            : t('myListings.card.expires', { date: date(listing.expiresAt) }),
        ]
          .filter((part) => part !== null)
          .join(' · ');
      case 'expired':
        return listing.expiresAt === null
          ? null
          : t('myListings.card.expired_on', { date: date(listing.expiresAt) });
      case 'reserved':
      case 'sold':
        return listing.publishedAt === null
          ? null
          : t('myListings.card.published', { date: date(listing.publishedAt) });
      default:
        return t('myListings.card.edited', { date: date(listing.updatedAt) });
    }
  };

  const tabId = (item: MyListingTab) => `${id}-tab-${item}`;

  return (
    <div className={styles.page}>
      <h1 className={styles.pageTitle}>{t('myListings.title')}</h1>
      <div className={styles.row}>
        <LinkButton href="/sell/new" inline>
          {t('sell.entry.start')}
        </LinkButton>
      </div>

      <div className={styles.tabs} role="tablist" aria-label={t('myListings.tabs_label')}>
        {MY_LISTING_TABS.map((item) => (
          <button
            key={item}
            ref={(element) => {
              if (element === null) tabRefs.current.delete(item);
              else tabRefs.current.set(item, element);
            }}
            id={tabId(item)}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={item === tab}
            aria-controls={`${id}-panel`}
            tabIndex={item === tab ? 0 : -1}
            onKeyDown={onTabKeyDown}
            onClick={() => {
              chooseTab(item);
            }}
          >
            {t(`myListings.tab.${item}`)}
          </button>
        ))}
      </div>

      {success === null ? null : <Notice tone="success">{t(success)}</Notice>}
      {actionError !== null && pending === null ? (
        <Notice tone="error">{translateCode(actionError)}</Notice>
      ) : null}

      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={tabId(tab)} className={styles.stack}>
        {list.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
        {list.status === 'error' ? (
          <>
            <Notice tone="error">{translateCode(list.key, 'myListings.load_failed')}</Notice>
            <Button variant="secondary" onClick={refresh}>
              {t('common.retry')}
            </Button>
          </>
        ) : null}
        {list.status === 'ready' && list.items.length === 0 ? (
          <div className={styles.stack}>
            <p className={styles.muted}>{t(`myListings.empty.${tab}`)}</p>
            <LinkButton href="/sell/new" variant="secondary">
              {t('myListings.empty.cta')}
            </LinkButton>
          </div>
        ) : null}
        {list.status === 'ready' && list.items.length > 0 ? (
          <ul className={styles.cards}>
            {list.items.map((listing) => {
              const actions = myListingActions(listing, now());
              const line = dateLine(listing);
              return (
                <li key={listing.id} className={styles.card}>
                  <div className={styles.cardThumb}>
                    {listing.coverPhotoUrl === null ? (
                      <span>{t('myListings.card.no_photo')}</span>
                    ) : (
                      // Processed CDN thumbnail; next/image adds nothing here.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={listing.coverPhotoUrl} alt="" />
                    )}
                  </div>
                  <div className={styles.cardBody}>
                    <h2 className={styles.cardTitle}>
                      {listing.title ?? t('myListings.card.untitled')}
                    </h2>
                    <p className={styles.progressText}>
                      {listing.pricePaise === null
                        ? t('myListings.card.no_price')
                        : formatPrice(listing.pricePaise, language)}
                    </p>
                    <div className={styles.row}>
                      <span
                        className={[styles.badge, BADGE_TONE[listing.status]]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {t(`listing.status.${listing.status}`)}
                      </span>
                      <span className={styles.small}>
                        {listing.viewCount === 1
                          ? t('myListings.card.views_one')
                          : t('myListings.card.views', { count: listing.viewCount })}
                      </span>
                    </div>
                    {(offerCounts.get(listing.id) ?? 0) > 0 ? (
                      <p className={styles.small}>
                        {offerCounts.get(listing.id) === 1
                          ? t('myListings.card.offers_one')
                          : t('myListings.card.offers', {
                              count: offerCounts.get(listing.id) ?? 0,
                            })}{' '}
                        · <Link href="/chats">{t('myListings.card.offers_link')}</Link>
                      </p>
                    ) : null}
                    {line === null || line === '' ? null : <p className={styles.small}>{line}</p>}
                    {listing.status === 'rejected' && listing.rejectionReason !== null ? (
                      <p className={styles.error}>
                        {t('myListings.card.rejected_reason', {
                          reason: translateCode(listing.rejectionReason, 'common.error.unexpected'),
                        })}
                      </p>
                    ) : null}
                    {listing.status === 'sold' && refunded.has(listing.id) ? (
                      <p className={styles.small}>{t('listing.relist.hint')}</p>
                    ) : null}
                    <div className={styles.cardActions}>
                      {listing.status === 'sold' && refunded.has(listing.id) ? (
                        <Button
                          inline
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => {
                            setActionError(null);
                            setPending({ action: 'relist', listing });
                          }}
                        >
                          {t('listing.relist')}
                        </Button>
                      ) : null}
                      {isPublicStatus(listing.status) && listing.title !== null ? (
                        <LinkButton
                          href={listingPath({ id: listing.id, title: listing.title })}
                          inline
                          variant="secondary"
                        >
                          {t('myListings.action.view')}
                        </LinkButton>
                      ) : null}
                      {actions.map((action) => {
                        switch (action) {
                          case 'continue':
                          case 'edit':
                            return (
                              <LinkButton
                                key={action}
                                href={wizardHref(listing.id, action)}
                                inline
                                variant={action === 'continue' ? 'primary' : 'secondary'}
                              >
                                {t(`myListings.action.${action}`)}
                              </LinkButton>
                            );
                          case 'renew':
                            return (
                              <Button
                                key={action}
                                inline
                                variant="secondary"
                                busy={busy === listing.id}
                                disabled={busy !== null}
                                onClick={() => {
                                  void run(listing, 'renew');
                                }}
                              >
                                {t('myListings.action.renew')}
                              </Button>
                            );
                          case 'mark_sold':
                          case 'delete_draft':
                          case 'remove':
                            return (
                              <Button
                                key={action}
                                inline
                                variant={action === 'mark_sold' ? 'secondary' : 'ghost'}
                                disabled={busy !== null}
                                onClick={() => {
                                  setActionError(null);
                                  setPending({ action, listing });
                                }}
                              >
                                {t(`myListings.action.${action}`)}
                              </Button>
                            );
                        }
                      })}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        {list.status === 'ready' && list.moreError !== null ? (
          <Notice tone="error">{translateCode(list.moreError, 'myListings.load_failed')}</Notice>
        ) : null}
        {list.status === 'ready' && list.nextCursor !== null ? (
          <Button
            variant="secondary"
            busy={list.loadingMore}
            onClick={() => {
              void loadMore();
            }}
          >
            {list.loadingMore ? t('common.loading') : t('myListings.load_more')}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={pending === null ? '' : t(CONFIRM_TEXT[pending.action].title)}
        body={pending === null ? '' : t(CONFIRM_TEXT[pending.action].body)}
        confirmLabel={pending === null ? '' : t(CONFIRM_TEXT[pending.action].confirm)}
        cancelLabel={t('common.cancel')}
        busy={pending !== null && busy === pending.listing.id}
        onConfirm={() => {
          if (pending !== null) void run(pending.listing, pending.action);
        }}
        onCancel={() => {
          setPending(null);
          setActionError(null);
        }}
      >
        {actionError === null ? null : <Notice tone="error">{translateCode(actionError)}</Notice>}
      </ConfirmDialog>
    </div>
  );
}
