'use client';

import { canResubmitPayoutAccount, type PayoutAccount } from '@bholtav/validation';
import { useEffect, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import styles from '@/components/notifications/NotificationSettings.module.css';
import { Notice } from '@/components/Notice';
import ordersStyles from '@/components/orders/Orders.module.css';
import { Screen, screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import {
  createPayoutAccount,
  fetchPayoutAccount,
  refreshPayoutAccount,
  setSecurePayEnabled,
  type OrderResult,
} from '@/lib/orders/order-api';
import {
  EMPTY_PAYOUT_FORM,
  validatePayoutForm,
  type PayoutFormField,
  type PayoutFormValues,
} from '@/lib/orders/orders';

type State =
  | { status: 'loading' }
  | { status: 'error'; key: string }
  | { status: 'ready'; account: PayoutAccount | null };

type TextFieldName = Exclude<PayoutFormField, 'acceptTerms'>;

interface FieldSpec {
  readonly name: TextFieldName;
  readonly label: AppMessageKey;
  readonly hint?: AppMessageKey;
  readonly autoComplete: string;
  readonly inputMode?: 'text' | 'email' | 'numeric';
  readonly uppercase?: boolean;
}

const SECTIONS: readonly { title: AppMessageKey; fields: readonly FieldSpec[] }[] = [
  {
    title: 'payout.section.about',
    fields: [
      { name: 'legalName', label: 'payout.form.legal_name', autoComplete: 'name' },
      { name: 'email', label: 'payout.form.email', autoComplete: 'email', inputMode: 'email' },
      {
        name: 'pan',
        label: 'payout.form.pan',
        hint: 'payout.form.pan_help',
        autoComplete: 'off',
        uppercase: true,
      },
    ],
  },
  {
    title: 'payout.section.address',
    fields: [
      { name: 'addressLine1', label: 'payout.form.address_line1', autoComplete: 'address-line1' },
      { name: 'addressLine2', label: 'payout.form.address_line2', autoComplete: 'address-line2' },
      { name: 'city', label: 'payout.form.city', autoComplete: 'address-level2' },
      { name: 'state', label: 'payout.form.state', autoComplete: 'address-level1' },
      {
        name: 'postalCode',
        label: 'payout.form.postal_code',
        autoComplete: 'postal-code',
        inputMode: 'numeric',
      },
    ],
  },
  {
    title: 'payout.section.bank',
    fields: [
      { name: 'beneficiaryName', label: 'payout.form.beneficiary_name', autoComplete: 'off' },
      {
        name: 'bankAccountNumber',
        label: 'payout.form.bank_account_number',
        autoComplete: 'off',
        inputMode: 'numeric',
      },
      {
        name: 'ifsc',
        label: 'payout.form.ifsc',
        hint: 'payout.form.ifsc_help',
        autoComplete: 'off',
        uppercase: true,
      },
    ],
  },
];

/**
 * Secure Pay setup for sellers (Step 17; brief §8.3, user decision: in-app KYC form sent to the
 * Razorpay Route API). The form is checked with the shared schema first. The full PAN and bank
 * account number go to Razorpay through our API and are never stored: the account view shows only
 * their last 4 characters. Once Razorpay activates the account the seller can switch Secure Pay on.
 */
export function PayoutAccountScreen() {
  const { t, translateCode } = useI18n();
  const { client } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [values, setValues] = useState<PayoutFormValues>(EMPTY_PAYOUT_FORM);
  const [errors, setErrors] = useState<Partial<Record<PayoutFormField, string>>>({});
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<AppMessageKey | null>(null);
  const resubmitting =
    state.status === 'ready' &&
    state.account !== null &&
    canResubmitPayoutAccount(state.account.status);

  useEffect(() => {
    let active = true;
    void fetchPayoutAccount(client).then((result) => {
      if (!active) return;
      setState(
        result.ok
          ? { status: 'ready', account: result.data }
          : { status: 'error', key: result.key },
      );
    });
    return () => {
      active = false;
    };
  }, [client, reload]);

  const set = (name: TextFieldName, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    const checked = validatePayoutForm(values);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    // While Razorpay asks for clarification, the same request sends the corrected details (Step 20).
    const result = await createPayoutAccount(client, checked.body);
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    // The full PAN and account number are not kept in the page once sent.
    setValues(EMPTY_PAYOUT_FORM);
    setShowForm(false);
    setState({ status: 'ready', account: result.data });
    setNotice(resubmitting ? 'payout.resubmit.success' : 'payout.created');
  };

  const update = async (
    change: () => Promise<OrderResult<PayoutAccount>>,
    done: AppMessageKey | null,
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await change();
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    setState({ status: 'ready', account: result.data });
    setNotice(done);
  };

  if (state.status === 'loading') {
    return (
      <Screen title={t('payout.title')}>
        <p role="status">{t('common.loading')}</p>
      </Screen>
    );
  }

  if (state.status === 'error') {
    return (
      <Screen title={t('payout.title')}>
        <Notice tone="error">{translateCode(state.key)}</Notice>
        <Button
          inline
          variant="secondary"
          onClick={() => {
            setState({ status: 'loading' });
            setReload((value) => value + 1);
          }}
        >
          {t('common.retry')}
        </Button>
      </Screen>
    );
  }

  const { account } = state;
  const fieldError = (name: PayoutFormField): string | null => {
    const key = errors[name];
    return key === undefined ? null : translateCode(key);
  };

  return (
    <Screen title={t('payout.title')} subtitle={t('payout.intro')}>
      {notice === null ? null : <Notice tone="success">{t(notice)}</Notice>}
      {error === null ? null : <Notice tone="error">{translateCode(error)}</Notice>}

      {account === null ? null : (
        <section className={ordersStyles.section}>
          <h2 className={ordersStyles.sectionTitle}>
            {t('payout.status_label', { status: t(`payout.status.${account.status}`) })}
          </h2>
          <p className={ordersStyles.muted}>{t(`payout.status_help.${account.status}`)}</p>
          <p>{account.legalName}</p>
          <p className={ordersStyles.muted}>
            {t('payout.masked.pan', { last4: account.panLast4 })}
          </p>
          <p className={ordersStyles.muted}>
            {t('payout.masked.bank', { last4: account.bankAccountLast4, ifsc: account.ifsc })}
          </p>
          {account.requirements.length === 0 ? null : (
            <>
              <p className={ordersStyles.methodTitle}>{t('payout.requirements.title')}</p>
              <ul className={ordersStyles.tips}>
                {account.requirements.map((item) => (
                  <li key={item.field}>
                    {item.reason === null
                      ? item.field
                      : t('payout.requirement', { field: item.field, reason: item.reason })}
                  </li>
                ))}
              </ul>
            </>
          )}
          <label className={styles.switch}>
            <input
              type="checkbox"
              checked={account.securePayEnabled}
              disabled={busy || account.status !== 'activated'}
              onChange={(event) => {
                const enabled = event.target.checked;
                void update(() => setSecurePayEnabled(client, enabled), 'payout.switch.saved');
              }}
            />
            <span className={styles.switchText}>
              <span className={styles.switchTitle}>{t('payout.switch.label')}</span>
              <span className={styles.description}>
                {account.status === 'activated'
                  ? t('payout.switch.description')
                  : t('payout.switch.not_activated')}
              </span>
            </span>
          </label>
          <div className={ordersStyles.links}>
            <Button
              inline
              variant="secondary"
              busy={busy}
              onClick={() => {
                void update(() => refreshPayoutAccount(client), null);
              }}
            >
              {t('payout.refresh')}
            </Button>
            {resubmitting && !showForm ? (
              <Button
                inline
                onClick={() => {
                  setShowForm(true);
                }}
              >
                {t('payout.resubmit.title')}
              </Button>
            ) : null}
            {account.status === 'created' && !showForm ? (
              // A setup interrupted by a Razorpay error continues when the form is sent again.
              <Button
                inline
                variant="ghost"
                onClick={() => {
                  setShowForm(true);
                }}
              >
                {t('payout.form.submit')}
              </Button>
            ) : null}
          </div>
        </section>
      )}

      {account === null || showForm ? (
        <form
          className={screenStyles.stack}
          noValidate
          autoComplete="off"
          onSubmit={(event) => {
            void onSubmit(event);
          }}
        >
          {resubmitting ? (
            <section className={ordersStyles.section}>
              <h2 className={ordersStyles.sectionTitle}>{t('payout.resubmit.title')}</h2>
              <p className={ordersStyles.muted}>{t('payout.resubmit.intro')}</p>
              {account === null || account.requirements.length === 0 ? null : (
                <p>
                  {t('payout.resubmit.fields', {
                    fields: account.requirements.map((item) => item.field).join(', '),
                  })}
                </p>
              )}
            </section>
          ) : null}
          {SECTIONS.map((section) => (
            <fieldset key={section.title} className={styles.fieldset} disabled={busy}>
              <legend className={styles.legend}>{t(section.title)}</legend>
              {section.fields.map((field) => (
                <TextField
                  key={field.name}
                  name={field.name}
                  label={t(field.label)}
                  {...(field.hint === undefined ? {} : { hint: t(field.hint) })}
                  autoComplete={field.autoComplete}
                  inputMode={field.inputMode ?? 'text'}
                  spellCheck={false}
                  value={values[field.name]}
                  error={fieldError(field.name)}
                  onChange={(event) => {
                    const value = event.target.value;
                    set(field.name, field.uppercase === true ? value.toUpperCase() : value);
                  }}
                />
              ))}
            </fieldset>
          ))}
          <label className={ordersStyles.checkbox}>
            <input
              type="checkbox"
              checked={values.acceptTerms}
              disabled={busy}
              onChange={(event) => {
                const acceptTerms = event.target.checked;
                setValues((current) => ({ ...current, acceptTerms }));
                setErrors((current) => ({ ...current, acceptTerms: undefined }));
              }}
            />
            <span>{t('payout.form.accept_terms')}</span>
          </label>
          {errors.acceptTerms === undefined ? null : (
            <p className={ordersStyles.error} role="alert">
              {translateCode(errors.acceptTerms)}
            </p>
          )}
          <Notice>{t('payout.form.privacy_note')}</Notice>
          <Button type="submit" busy={busy}>
            {busy
              ? t('payout.form.submitting')
              : resubmitting
                ? t('payout.resubmit.submit')
                : t('payout.form.submit')}
          </Button>
        </form>
      ) : null}
    </Screen>
  );
}
