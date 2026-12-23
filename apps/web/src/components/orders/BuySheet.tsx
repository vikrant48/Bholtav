'use client';

import type { DealMethod } from '@bholtav/shared-types';
import { orderPath, type PurchaseOptions } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { useIdempotencyKeys } from '@/lib/offers/use-offer-action';
import { createOrder, startCheckout } from '@/lib/orders/order-api';
import { feeBreakdownText, feePercentText } from '@/lib/orders/orders';
import { formatPrice } from '@/lib/sell/format';
import styles from './Orders.module.css';

export interface BuySheetProps {
  listingId: string;
  options: PurchaseOptions;
  onClose: () => void;
}

const SAFETY_TIPS = [
  'buy.safety.public_place',
  'buy.safety.check_item',
  'buy.safety.no_advance',
  'buy.safety.bring_someone',
] as const;

/**
 * How the buyer completes the purchase (Step 17): Meet in person (free, with safety tips) or
 * Secure Pay (escrow, with the buyer protection fee breakdown; disabled with a short reason when the
 * seller does not offer it). Meet in person opens the order screen; Secure Pay continues to the
 * checkout page.
 */
export function BuySheet({ listingId, options, onClose }: BuySheetProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const router = useRouter();
  const name = useId();
  const keys = useIdempotencyKeys();
  const checkoutKeys = useIdempotencyKeys();
  const [method, setMethod] = useState<DealMethod>('meet_in_person');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const price = formatPrice(options.pricePaise, language);
  const total = formatPrice(options.totalPaise, language);

  const submit = async () => {
    if (busy) return;
    if (method === 'secure_pay' && !options.securePayAvailable) return;
    setBusy(true);
    setError(null);
    const created = await createOrder(
      client,
      { listingId, method },
      keys.keyFor(`order:${listingId}:${method}`),
    );
    keys.settle(created.ok ? null : created.key);
    if (!created.ok) {
      setBusy(false);
      setError(created.key);
      return;
    }
    const order = created.data;
    if (order.method === 'secure_pay') {
      const session = await startCheckout(client, order.id, checkoutKeys.keyFor(`pay:${order.id}`));
      checkoutKeys.settle(session.ok ? null : session.key);
      // Without a checkout link the order screen still offers "Pay".
      router.push(session.ok ? session.data.url : orderPath(order.id));
      return;
    }
    router.push(orderPath(order.id));
  };

  return (
    <Dialog
      title={options.reservedForYou ? t('buy.complete_purchase') : t('buy.title')}
      closeLabel={t('common.close')}
      variant="sheet"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className={styles.footer}>
          <Button inline variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            inline
            busy={busy}
            onClick={() => {
              void submit();
            }}
          >
            {busy
              ? t('buy.creating')
              : method === 'secure_pay'
                ? t('buy.confirm_secure_pay', { total })
                : t('buy.confirm_meetup')}
          </Button>
        </div>
      }
    >
      <div className={styles.form}>
        <p className={styles.muted}>{t('buy.price', { price })}</p>
        <fieldset className={styles.methods}>
          <legend className={styles.methodTitle}>{t('buy.title')}</legend>
          <label className={styles.method}>
            <input
              type="radio"
              name={name}
              value="meet_in_person"
              checked={method === 'meet_in_person'}
              onChange={() => {
                setMethod('meet_in_person');
              }}
            />
            <span className={styles.methodBody}>
              <span className={styles.methodTitle}>{t('buy.method.meet_in_person')}</span>
              <span className={styles.muted}>{t('buy.method.meet_in_person.description')}</span>
            </span>
          </label>
          <label className={styles.method}>
            <input
              type="radio"
              name={name}
              value="secure_pay"
              checked={method === 'secure_pay'}
              disabled={!options.securePayAvailable}
              onChange={() => {
                setMethod('secure_pay');
              }}
            />
            <span className={styles.methodBody}>
              <span className={styles.methodTitle}>{t('buy.method.secure_pay')}</span>
              <span className={styles.muted}>
                {options.securePayAvailable
                  ? t('buy.method.secure_pay.description')
                  : t('buy.secure_pay.unavailable')}
              </span>
            </span>
          </label>
        </fieldset>

        {method === 'meet_in_person' ? (
          <>
            <p className={styles.tipsTitle}>{t('buy.safety.title')}</p>
            <ul className={styles.tips}>
              {SAFETY_TIPS.map((tip) => (
                <li key={tip}>{t(tip)}</li>
              ))}
            </ul>
            <p className={styles.muted}>{t('buy.meetup.note')}</p>
          </>
        ) : (
          <>
            <dl className={styles.amounts}>
              <dt>{t('buy.item_label')}</dt>
              <dd>{price}</dd>
              <dt>{t('buy.fee_label', { percent: feePercentText(options.feeBps) })}</dt>
              <dd>{formatPrice(options.buyerFeePaise, language)}</dd>
              <dt className={styles.total}>{t('buy.total_label')}</dt>
              <dd className={styles.total}>{total}</dd>
            </dl>
            <p className={styles.muted}>{feeBreakdownText(options, language, t)}</p>
            <p className={styles.muted}>{t('buy.secure_pay.how_short')}</p>
          </>
        )}
        <p className={styles.muted}>{t('buy.reserved_note')}</p>
        {error === null ? null : (
          <p className={styles.error} role="alert">
            {translateCode(error)}
          </p>
        )}
      </div>
    </Dialog>
  );
}
