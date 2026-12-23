import type { DealMethod } from '@bholtav/shared-types';
import type { PurchaseOptions } from '@bholtav/validation';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { SheetFrame } from '@/components/offers/sheet-frame';
import { type ChoiceOption, SingleChoice } from '@/components/sell/choice-group';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatPrice, localeOf } from '@/lib/sell/format';

const BPS_PER_PERCENT = 100;

const SAFETY_TIPS = [
  'buy.safety.public_place',
  'buy.safety.check_item',
  'buy.safety.no_advance',
  'buy.safety.bring_someone',
] as const;

/** Meet-in-person safety tips (also on the order screen). */
export function SafetyTips() {
  const { t } = useI18n();
  return (
    <View testID="safety-tips" className="gap-1 rounded-lg bg-surface p-3 dark:bg-surface-dark">
      <Text className="text-base font-semibold text-text dark:text-text-dark">
        {t('buy.safety.title')}
      </Text>
      {SAFETY_TIPS.map((key) => (
        <Text key={key} className="text-sm text-text dark:text-text-dark">
          {`• ${t(key)}`}
        </Text>
      ))}
    </View>
  );
}

function AmountRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className={`text-base text-text dark:text-text-dark ${strong ? 'font-semibold' : ''}`}>
        {label}
      </Text>
      <Text className={`text-base text-text dark:text-text-dark ${strong ? 'font-semibold' : ''}`}>
        {value}
      </Text>
    </View>
  );
}

/**
 * "How do you want to buy?": meet in person (free, with safety tips) or Secure Pay (with the
 * buyer protection fee breakdown). Secure Pay is not offered when the seller has not set it up or
 * payments are not configured (`securePayAvailable`), with a short explanation.
 */
export function BuySheet({
  options,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  options: PurchaseOptions;
  submitting: boolean;
  /** Translated error of the last attempt. */
  error: string | null;
  onSubmit: (method: DealMethod) => void;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const [method, setMethod] = useState<DealMethod>('meet_in_person');
  const price = formatPrice(options.pricePaise, language);
  const fee = formatPrice(options.buyerFeePaise, language);
  const total = formatPrice(options.totalPaise, language);
  const percent = new Intl.NumberFormat(localeOf(language), { maximumFractionDigits: 2 }).format(
    options.feeBps / BPS_PER_PERCENT,
  );

  const choices: ChoiceOption<DealMethod>[] = [
    {
      value: 'meet_in_person',
      label: t('buy.method.meet_in_person'),
      hint: t('buy.method.meet_in_person.description'),
    },
    ...(options.securePayAvailable
      ? [
          {
            value: 'secure_pay' as const,
            label: t('buy.method.secure_pay'),
            hint: t('buy.method.secure_pay.description'),
          },
        ]
      : []),
  ];
  const chosen = options.securePayAvailable ? method : 'meet_in_person';

  return (
    <SheetFrame
      title={options.reservedForYou ? t('buy.complete_purchase') : t('product.action.buy_now')}
      onClose={onClose}
      testID="buy-sheet"
    >
      <Text className="text-base text-text dark:text-text-dark">{t('buy.price', { price })}</Text>
      {options.reservedForYou ? null : (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('buy.reserved_note')}
        </Text>
      )}
      <SingleChoice
        label={t('buy.title')}
        options={choices}
        value={chosen}
        layout="column"
        disabled={submitting}
        onChange={(next) => {
          if (next !== null) setMethod(next);
        }}
      />
      {options.securePayAvailable ? null : (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('buy.secure_pay.unavailable')}
        </Text>
      )}
      {chosen === 'meet_in_person' ? (
        <View className="gap-2">
          <SafetyTips />
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('buy.meetup.note')}
          </Text>
        </View>
      ) : (
        <View
          testID="fee-breakdown"
          className="gap-2 rounded-lg bg-surface p-3 dark:bg-surface-dark"
        >
          <AmountRow label={t('buy.item_label')} value={price} />
          <AmountRow label={t('buy.fee_label', { percent })} value={fee} />
          <AmountRow label={t('buy.total_label')} value={total} strong />
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('buy.fee_breakdown', { price, fee, total })}
          </Text>
        </View>
      )}
      {error === null ? null : <Notice message={error} />}
      <Button
        label={
          chosen === 'meet_in_person'
            ? t('buy.confirm_meetup')
            : t('buy.confirm_secure_pay', { total })
        }
        loading={submitting}
        onPress={() => {
          onSubmit(chosen);
        }}
      />
    </SheetFrame>
  );
}
