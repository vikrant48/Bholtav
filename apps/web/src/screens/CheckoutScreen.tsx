'use client';

import { lightTheme } from '@bholtav/ui-tokens';
import { checkoutTokenSchema, orderPath, type CheckoutDetails } from '@bholtav/validation';
import { useEffect, useState } from 'react';
import { Button, LinkButton } from '@/components/Button';
import { Notice } from '@/components/Notice';
import styles from '@/components/orders/Orders.module.css';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { useIdempotencyKeys } from '@/lib/offers/use-offer-action';
import { fetchCheckoutDetails, verifyCheckout } from '@/lib/orders/order-api';
import { appOrderUrl } from '@/lib/orders/orders';
import { openRazorpayCheckout } from '@/lib/orders/razorpay';
import { formatPrice } from '@/lib/sell/format';

/** Name shown in the Razorpay payment window. */
const MERCHANT_NAME = 'Bholtav';

/** Codes meaning the link (token) no longer works. */
const LINK_CODES: ReadonlySet<string> = new Set([
  'order.checkout_token_invalid',
  'order.not_found',
  'validation.invalid',
]);

type State =
  | { status: 'loading' }
  | { status: 'unavailable'; key: string }
  | {
      status: 'ready';
      details: CheckoutDetails;
      /** opening: the payment window is open; verifying: the server is checking the payment. */
      phase: 'idle' | 'opening' | 'verifying';
      /** Why the last attempt did not finish (a code or message key). */
      problem: string | null;
    }
  | { status: 'paid'; details: CheckoutDetails };

export interface CheckoutScreenProps {
  orderId: string;
  token: string;
  /** Opened from the mobile app: send the buyer back to it afterwards. */
  returnToApp: boolean;
}

/**
 * The Secure Pay checkout page (Step 17), also used by the mobile app (no website session needed:
 * the checkout token identifies the order). It loads the order's Razorpay order, opens Razorpay
 * Checkout (no prefill of phone or email), and has the server verify the payment's signature. The
 * key secret never reaches the browser; only the public key ID comes from the API.
 */
export function CheckoutScreen({ orderId, token, returnToApp }: CheckoutScreenProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const verifyKeys = useIdempotencyKeys();
  const tokenValid = checkoutTokenSchema.safeParse(token).success;
  const [loaded, setState] = useState<State>({ status: 'loading' });
  // A malformed link is refused without asking the API.
  const state: State = tokenValid ? loaded : { status: 'unavailable', key: 'pay.link_invalid' };

  useEffect(() => {
    if (!tokenValid) return;
    let active = true;
    void fetchCheckoutDetails(client, token).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setState({
          status: 'unavailable',
          key: LINK_CODES.has(result.key) ? 'pay.link_invalid' : result.key,
        });
        return;
      }
      const details = result.data;
      if (details.orderId !== orderId) {
        setState({ status: 'unavailable', key: 'pay.link_invalid' });
      } else if (details.status === 'awaiting_payment') {
        setState({ status: 'ready', details, phase: 'idle', problem: null });
      } else if (details.status === 'cancelled') {
        setState({ status: 'unavailable', key: 'pay.not_payable' });
      } else {
        setState({ status: 'paid', details });
      }
    });
    return () => {
      active = false;
    };
  }, [client, orderId, token, tokenValid]);

  // Back to the app after paying (the in-app browser session ends on this link).
  useEffect(() => {
    if (state.status === 'paid' && returnToApp) window.location.assign(appOrderUrl(orderId));
  }, [orderId, returnToApp, state.status]);

  const pay = async () => {
    if (state.status !== 'ready' || state.phase !== 'idle') return;
    const { details } = state;
    setState({ status: 'ready', details, phase: 'opening', problem: null });
    const outcome = await openRazorpayCheckout(details, {
      name: MERCHANT_NAME,
      color: lightTheme.primary,
    });
    if (outcome.kind !== 'success') {
      setState({
        status: 'ready',
        details,
        phase: 'idle',
        problem:
          outcome.kind === 'failed'
            ? 'pay.failed'
            : outcome.kind === 'dismissed'
              ? 'pay.dismissed'
              : 'common.error.network',
      });
      return;
    }
    setState({ status: 'ready', details, phase: 'verifying', problem: null });
    const verified = await verifyCheckout(
      client,
      token,
      outcome.payment,
      verifyKeys.keyFor(`verify:${outcome.payment.razorpayPaymentId}`),
    );
    verifyKeys.settle(verified.ok ? null : verified.key);
    if (verified.ok && verified.data.status !== 'awaiting_payment') {
      setState({ status: 'paid', details: verified.data });
      return;
    }
    setState({
      status: 'ready',
      details,
      phase: 'idle',
      problem: verified.ok ? 'pay.failed' : verified.key,
    });
  };

  if (state.status === 'loading') {
    return (
      <Screen title={t('pay.title')}>
        <p role="status">{t('pay.loading')}</p>
      </Screen>
    );
  }

  if (state.status === 'unavailable') {
    return (
      <Screen title={t('pay.title')}>
        <Notice tone="error">{translateCode(state.key)}</Notice>
        {returnToApp ? (
          <LinkButton href={appOrderUrl(orderId)} variant="secondary">
            {t('pay.success.open_app')}
          </LinkButton>
        ) : (
          <LinkButton href={orderPath(orderId)} variant="secondary">
            {t('pay.open_order')}
          </LinkButton>
        )}
      </Screen>
    );
  }

  if (state.status === 'paid') {
    return (
      <Screen title={t('pay.success.title')}>
        <Notice tone="success">
          {state.details.status === 'paid' ? t('pay.success.body') : t('pay.already_paid')}
        </Notice>
        {returnToApp ? (
          <LinkButton href={appOrderUrl(orderId)}>{t('pay.success.open_app')}</LinkButton>
        ) : (
          <LinkButton href={orderPath(orderId)}>{t('pay.success.view_order')}</LinkButton>
        )}
      </Screen>
    );
  }

  const { details, phase, problem } = state;
  const amount = formatPrice(details.amountPaise, language);
  return (
    <Screen title={t('pay.title')}>
      <p>{t('pay.summary', { amount, title: details.listingTitle })}</p>
      {problem === null ? null : <Notice tone="error">{translateCode(problem)}</Notice>}
      {phase === 'idle' ? null : (
        <p role="status" className={styles.muted}>
          {phase === 'opening' ? t('pay.opening') : t('pay.verifying')}
        </p>
      )}
      <Button
        busy={phase !== 'idle'}
        onClick={() => {
          void pay();
        }}
      >
        {problem === null ? t('pay.button', { amount }) : t('pay.retry')}
      </Button>
      <p className={styles.muted}>{t('pay.secure_note')}</p>
    </Screen>
  );
}
