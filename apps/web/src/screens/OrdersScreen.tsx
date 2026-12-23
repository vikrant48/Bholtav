'use client';

import { ORDER_ROLES, orderPath, type Order, type OrderRole } from '@bholtav/validation';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import styles from '@/components/orders/Orders.module.css';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fetchOrders } from '@/lib/orders/order-api';
import { ordersHref } from '@/lib/orders/orders';
import { formatDate, formatPrice } from '@/lib/sell/format';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | {
      status: 'ready';
      items: readonly Order[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError: string | null;
    };

const TAB_LABEL = { buyer: 'orders.tab.buying', seller: 'orders.tab.selling' } as const;
const EMPTY_LABEL = { buyer: 'orders.empty.buying', seller: 'orders.empty.selling' } as const;

export interface OrdersScreenProps {
  initialRole: OrderRole;
}

/** "My orders" (Step 17): Buying and Selling tabs, newest first, each opening its order screen. */
export function OrdersScreen({ initialRole }: OrdersScreenProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const id = useId();
  const [role, setRole] = useState<OrderRole>(initialRole);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void fetchOrders(client, role, null).then((result) => {
      if (!active) return;
      setList(
        result.ok
          ? {
              status: 'ready',
              items: result.data.items,
              nextCursor: result.data.nextCursor,
              loadingMore: false,
              moreError: null,
            }
          : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, role, reload]);

  const chooseRole = (next: OrderRole) => {
    if (next === role) return;
    setRole(next);
    setList({ status: 'loading' });
    router.replace(ordersHref(next), { scroll: false });
  };

  const loadMore = async () => {
    if (list.status !== 'ready' || list.nextCursor === null) return;
    setList({ ...list, loadingMore: true, moreError: null });
    const result = await fetchOrders(client, role, list.nextCursor);
    setList((current) => {
      if (current.status !== 'ready') return current;
      return result.ok
        ? {
            ...current,
            items: [...current.items, ...result.data.items],
            nextCursor: result.data.nextCursor,
            loadingMore: false,
          }
        : { ...current, loadingMore: false, moreError: result.key };
    });
  };

  const tabId = (item: OrderRole) => `${id}-tab-${item}`;

  return (
    <Screen title={t('orders.title')}>
      <div className={styles.tabs} role="tablist" aria-label={t('orders.tabs_label')}>
        {ORDER_ROLES.map((item) => (
          <Button
            key={item}
            id={tabId(item)}
            inline
            role="tab"
            variant={item === role ? 'primary' : 'secondary'}
            aria-selected={item === role}
            aria-controls={`${id}-panel`}
            onClick={() => {
              chooseRole(item);
            }}
          >
            {t(TAB_LABEL[item])}
          </Button>
        ))}
      </div>

      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={tabId(role)} className={styles.form}>
        {list.status === 'loading' ? <p role="status">{t('common.loading')}</p> : null}
        {list.status === 'error' ? (
          <>
            <Notice tone="error">{translateCode(list.key)}</Notice>
            <Button
              inline
              variant="secondary"
              onClick={() => {
                setList({ status: 'loading' });
                setReload((value) => value + 1);
              }}
            >
              {t('common.retry')}
            </Button>
          </>
        ) : null}
        {list.status === 'ready' && list.items.length === 0 ? (
          <p className={styles.muted}>{t(EMPTY_LABEL[role])}</p>
        ) : null}
        {list.status === 'ready' && list.items.length > 0 ? (
          <ul className={styles.list}>
            {list.items.map((order) => (
              <li key={order.id}>
                <Link href={orderPath(order.id)} className={styles.item}>
                  <span className={styles.thumb}>
                    {order.listing.thumbnailUrl === null ? null : (
                      // Public CDN thumbnail.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={order.listing.thumbnailUrl} alt="" decoding="async" />
                    )}
                  </span>
                  <span className={styles.itemBody}>
                    <span className={styles.itemTitle}>{order.listing.title}</span>
                    <span className={styles.muted}>
                      {formatPrice(
                        order.role === 'buyer' ? order.totalPaise : order.pricePaise,
                        language,
                      )}{' '}
                      · {t(`order.method.${order.method}`)} ·{' '}
                      {formatDate(order.createdAt, language)}
                    </span>
                    <span className={styles.badge}>{t(`order.status.${order.status}`)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {list.status === 'ready' && list.moreError !== null ? (
          <Notice tone="error">{translateCode(list.moreError)}</Notice>
        ) : null}
        {list.status === 'ready' && list.nextCursor !== null ? (
          <Button
            variant="secondary"
            busy={list.loadingMore}
            onClick={() => {
              void loadMore();
            }}
          >
            {list.loadingMore ? t('common.loading') : t('orders.load_more')}
          </Button>
        ) : null}
        {list.status === 'ready' && list.items.length > 0 && list.nextCursor === null ? (
          <p className={styles.muted}>{t('orders.end')}</p>
        ) : null}
      </div>
    </Screen>
  );
}
