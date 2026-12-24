import {
  canResubmitPayoutAccount,
  type CreatePayoutAccountInput,
  createPayoutAccountSchema,
  type PayoutAccount,
} from '@bholtav/validation';
import { useState } from 'react';
import { Pressable, Switch, Text, type TextInputProps, View } from 'react-native';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Heading } from '@/components/heading';
import { Notice, type NoticeTone } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';
import {
  useCreatePayoutAccount,
  usePayoutAccount,
  useRefreshPayoutAccount,
  useUpdatePayoutSettings,
} from '@/lib/orders/queries';
import { useThemeColors } from '@/lib/theme';
import { issueKeysByField } from '@/lib/zod-issues';

type TextFieldName = Exclude<keyof CreatePayoutAccountInput, 'acceptTerms'>;

/** The KYC form fields in screen order, with their label, help and keyboard. */
const FIELDS: readonly {
  name: TextFieldName;
  label: AppMessageKey;
  hint?: AppMessageKey;
  input?: Pick<TextInputProps, 'keyboardType' | 'autoCapitalize' | 'autoComplete'>;
}[] = [
  { name: 'legalName', label: 'payout.form.legal_name', input: { autoComplete: 'name' } },
  {
    name: 'email',
    label: 'payout.form.email',
    input: { keyboardType: 'email-address', autoCapitalize: 'none', autoComplete: 'email' },
  },
  {
    name: 'pan',
    label: 'payout.form.pan',
    hint: 'payout.form.pan_help',
    input: { autoCapitalize: 'characters', autoComplete: 'off' },
  },
  { name: 'addressLine1', label: 'payout.form.address_line1' },
  { name: 'addressLine2', label: 'payout.form.address_line2' },
  { name: 'city', label: 'payout.form.city' },
  { name: 'state', label: 'payout.form.state' },
  {
    name: 'postalCode',
    label: 'payout.form.postal_code',
    input: { keyboardType: 'number-pad', autoComplete: 'postal-code' },
  },
  {
    name: 'bankAccountNumber',
    label: 'payout.form.bank_account_number',
    input: { keyboardType: 'number-pad', autoComplete: 'off' },
  },
  {
    name: 'ifsc',
    label: 'payout.form.ifsc',
    hint: 'payout.form.ifsc_help',
    input: { autoCapitalize: 'characters', autoComplete: 'off' },
  },
  { name: 'beneficiaryName', label: 'payout.form.beneficiary_name' },
];

type FormValues = Record<TextFieldName, string>;

const EMPTY_FORM: FormValues = {
  legalName: '',
  email: '',
  pan: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  bankAccountNumber: '',
  ifsc: '',
  beneficiaryName: '',
};

/**
 * The form as the request body: an empty optional line is left out, and the terms box must be
 * ticked (`createPayoutAccountSchema` reports it otherwise).
 */
export function payoutRequestInput(values: FormValues, acceptTerms: boolean): unknown {
  const { addressLine2, ...rest } = values;
  return {
    ...rest,
    ...(addressLine2.trim() === '' ? {} : { addressLine2 }),
    acceptTerms,
  };
}

/**
 * The KYC form: for a seller without a payout account, or sent again while Razorpay asks for
 * details to be clarified (`resubmit`, Step 20). Checked on the phone before it is sent.
 */
function PayoutForm({
  onCreated,
  resubmit = false,
}: {
  onCreated: () => void;
  resubmit?: boolean;
}) {
  const { t, translateCode } = useI18n();
  const readError = useApiErrorReader();
  // The same request sends the corrected details while Razorpay asks for clarification.
  const create = useCreatePayoutAccount();
  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    const parsed = createPayoutAccountSchema.safeParse(payoutRequestInput(values, acceptTerms));
    if (!parsed.success) {
      const keys = issueKeysByField(parsed.error);
      setFieldErrors(
        Object.fromEntries(Object.entries(keys).map(([field, key]) => [field, translateCode(key)])),
      );
      return;
    }
    setFieldErrors({});
    create.mutate(parsed.data, {
      onSuccess: () => {
        // Forget the full PAN and account number at once.
        setValues(EMPTY_FORM);
        create.reset();
        onCreated();
      },
      onError: (cause) => {
        const shown = readError(cause);
        setFieldErrors({ ...shown.fieldMessages });
        setError(shown.message);
        create.reset();
      },
    });
  };

  return (
    <View testID="payout-form" className="gap-4">
      <Notice tone="info" message={t('payout.form.privacy_note')} />
      {FIELDS.map((field) => (
        <TextField
          key={field.name}
          label={t(field.label)}
          hint={field.hint === undefined ? undefined : t(field.hint)}
          error={fieldErrors[field.name]}
          value={values[field.name]}
          editable={!create.isPending}
          autoCorrect={false}
          onChangeText={(text) => {
            setValues((current) => ({ ...current, [field.name]: text }));
          }}
          {...field.input}
        />
      ))}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: acceptTerms, disabled: create.isPending }}
        disabled={create.isPending}
        onPress={() => {
          setAcceptTerms((current) => !current);
        }}
        className="min-h-12 flex-row items-center gap-3 active:opacity-80"
      >
        <View
          className={`h-6 w-6 items-center justify-center rounded border ${
            acceptTerms
              ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
              : 'border-border-strong dark:border-border-strong-dark'
          }`}
        >
          {acceptTerms ? (
            <Text className="text-sm font-bold text-on-primary dark:text-on-primary-dark">✓</Text>
          ) : null}
        </View>
        <Text className="flex-1 text-base text-text dark:text-text-dark">
          {t('payout.form.accept_terms')}
        </Text>
      </Pressable>
      {fieldErrors.acceptTerms === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          className="text-sm text-danger dark:text-danger-dark"
        >
          {fieldErrors.acceptTerms}
        </Text>
      )}
      {error === null ? null : <Notice message={error} />}
      <Button
        label={
          create.isPending
            ? t('payout.form.submitting')
            : resubmit
              ? t('payout.resubmit.submit')
              : t('payout.form.submit')
        }
        loading={create.isPending}
        onPress={submit}
      />
    </View>
  );
}

/** The seller's account: status, masked details, what Razorpay asks for, and the switch. */
function PayoutStatus({
  account,
  onNotice,
}: {
  account: PayoutAccount;
  onNotice: (notice: { tone: NoticeTone; message: string }) => void;
}) {
  const { t } = useI18n();
  const colors = useThemeColors();
  const readError = useApiErrorReader();
  const update = useUpdatePayoutSettings();
  const refresh = useRefreshPayoutAccount();
  const activated = account.status === 'activated';

  return (
    <View testID="payout-status" className="gap-4">
      <View className="gap-1">
        <Text className="text-lg font-bold text-text dark:text-text-dark">
          {t('payout.status_label', { status: t(`payout.status.${account.status}`) })}
        </Text>
        <Text className="text-base text-text dark:text-text-dark">
          {t(`payout.status_help.${account.status}`)}
        </Text>
      </View>
      <View className="gap-1 rounded-lg bg-surface p-3 dark:bg-surface-dark">
        <Text className="text-base text-text dark:text-text-dark">{account.legalName}</Text>
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('payout.masked.pan', { last4: account.panLast4 })}
        </Text>
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('payout.masked.bank', { last4: account.bankAccountLast4, ifsc: account.ifsc })}
        </Text>
      </View>
      {account.requirements.length === 0 ? null : (
        <View testID="payout-requirements" className="gap-1">
          <Text className="text-base font-semibold text-text dark:text-text-dark">
            {t('payout.requirements.title')}
          </Text>
          {account.requirements.map((item) => (
            <Text key={item.field} className="text-sm text-text dark:text-text-dark">
              {item.reason === null ? `• ${item.field}` : `• ${item.field}: ${item.reason}`}
            </Text>
          ))}
        </View>
      )}
      <View className="min-h-12 flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-0.5">
          <Text className="text-base text-text dark:text-text-dark">
            {t('payout.switch.label')}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {activated ? t('payout.switch.description') : t('payout.switch.not_activated')}
          </Text>
        </View>
        <Switch
          accessibilityLabel={t('payout.switch.label')}
          value={account.securePayEnabled}
          disabled={!activated || update.isPending}
          trackColor={{ true: colors.primary, false: colors.border }}
          onValueChange={(securePayEnabled) => {
            update.mutate(securePayEnabled, {
              onSuccess: () => {
                onNotice({ tone: 'success', message: t('payout.switch.saved') });
              },
              onError: (cause) => {
                onNotice({ tone: 'error', message: readError(cause).message });
              },
            });
          }}
        />
      </View>
      {activated ? null : (
        <Button
          label={t('payout.refresh')}
          variant="secondary"
          loading={refresh.isPending}
          onPress={() => {
            refresh.mutate(undefined, {
              onError: (cause) => {
                onNotice({ tone: 'error', message: readError(cause).message });
              },
            });
          }}
        />
      )}
    </View>
  );
}

/**
 * Secure Pay setup for sellers (`/payout`): the KYC form (PAN, address, bank account), sent to
 * Razorpay through the API to create a Route linked account, then its status, what Razorpay asks
 * to clarify, and the Secure Pay switch once the account is active. Only the last 4 characters of
 * the PAN and account number come back; the app keeps nothing else.
 */
export function PayoutScreen({ onBack }: { onBack?: () => void }) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const account = usePayoutAccount();
  const [notice, setNotice] = useState<{ tone: NoticeTone; message: string } | null>(null);

  if (account.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (account.isError) {
    return (
      <CenteredMessage
        message={readError(account.error).message}
        actionLabel={t('common.retry')}
        onAction={() => {
          void account.refetch();
        }}
      />
    );
  }

  return (
    <Screen testID="payout-screen">
      {onBack === undefined ? null : (
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onBack} />
        </View>
      )}
      <Heading title={t('payout.title')} subtitle={t('payout.intro')} />
      {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}
      {account.data === null ? (
        <PayoutForm
          onCreated={() => {
            setNotice({ tone: 'success', message: t('payout.created') });
          }}
        />
      ) : (
        <PayoutStatus account={account.data} onNotice={setNotice} />
      )}
      {account.data !== null && canResubmitPayoutAccount(account.data.status) ? (
        <View testID="payout-resubmit" className="gap-3">
          <Heading title={t('payout.resubmit.title')} subtitle={t('payout.resubmit.intro')} />
          {account.data.requirements.length === 0 ? null : (
            <Text className="text-base text-text dark:text-text-dark">
              {t('payout.resubmit.fields', {
                fields: account.data.requirements.map((item) => item.field).join(', '),
              })}
            </Text>
          )}
          <PayoutForm
            resubmit
            onCreated={() => {
              setNotice({ tone: 'success', message: t('payout.resubmit.success') });
            }}
          />
        </View>
      ) : null}
    </Screen>
  );
}
