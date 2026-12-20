import { priceInputRupeesSchema, type SellDraftValues } from '@bholtav/validation';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { rupeesText } from '@/lib/sell/format';
import { useThemeColors } from '@/lib/theme';
import type { SellEdits } from '@/lib/sell/wizard-state';

/** Typed rupees → paise, null for empty text, or the message key of the problem. */
export function parseRupees(text: string): { paise: number | null } | { error: string } {
  if (text.trim() === '') return { paise: null };
  const parsed = priceInputRupeesSchema.safeParse(text);
  if (parsed.success) return { paise: parsed.data };
  return { error: parsed.error.issues[0]?.message ?? 'validation.price.invalid' };
}

/**
 * Step 5: asking price (in rupees; the API stores paise), "open to offers" and an optional hidden
 * minimum price that only the seller sees.
 */
export function PriceStep({
  values,
  onEdit,
  errorFor,
  readOnly,
}: {
  values: SellDraftValues;
  onEdit: (edit: SellEdits) => void;
  errorFor: (path: string) => string | undefined;
  readOnly: boolean;
}) {
  const { t, translateCode } = useI18n();
  const colors = useThemeColors();
  const [priceText, setPriceText] = useState(() => rupeesText(values.pricePaise));
  const [minText, setMinText] = useState(() => rupeesText(values.minPricePaise));
  const [priceError, setPriceError] = useState<string | null>(null);
  const [minError, setMinError] = useState<string | null>(null);

  const minAbovePrice =
    values.minPricePaise !== null &&
    values.pricePaise !== null &&
    values.minPricePaise > values.pricePaise;

  return (
    <View className="gap-4">
      <Heading title={t('sell.price.title')} subtitle={t('sell.price.subtitle')} />

      <TextField
        label={t('sell.price.price_label')}
        placeholder={t('sell.price.price_placeholder')}
        prefix="₹"
        value={priceText}
        keyboardType="number-pad"
        inputMode="numeric"
        editable={!readOnly}
        error={priceError === null ? errorFor('pricePaise') : translateCode(priceError)}
        onChangeText={(text) => {
          setPriceText(text);
          const parsed = parseRupees(text);
          if ('error' in parsed) {
            setPriceError(parsed.error);
            return;
          }
          setPriceError(null);
          onEdit({ pricePaise: parsed.paise });
        }}
      />

      <View className="flex-row items-center justify-between gap-4">
        <View className="flex-1">
          <Text className="text-base font-medium text-text dark:text-text-dark">
            {t('sell.price.open_to_offers')}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('sell.price.open_to_offers_hint')}
          </Text>
        </View>
        <Switch
          accessibilityLabel={t('sell.price.open_to_offers')}
          accessibilityHint={t('sell.price.open_to_offers_hint')}
          value={values.openToOffers}
          disabled={readOnly}
          trackColor={{ true: colors.primary, false: colors.border }}
          onValueChange={(openToOffers) => {
            onEdit({ openToOffers });
          }}
        />
      </View>

      <TextField
        label={t('sell.price.min_label')}
        placeholder={t('sell.price.min_placeholder')}
        prefix="₹"
        value={minText}
        keyboardType="number-pad"
        inputMode="numeric"
        editable={!readOnly}
        error={
          minError !== null
            ? translateCode(minError)
            : minAbovePrice
              ? t('validation.listing.min_price_above_price')
              : errorFor('minPricePaise')
        }
        onChangeText={(text) => {
          setMinText(text);
          const parsed = parseRupees(text);
          if ('error' in parsed) {
            setMinError(parsed.error);
            return;
          }
          setMinError(null);
          onEdit({ minPricePaise: parsed.paise });
        }}
      />
      {/* The privacy note stays visible even while the field shows an error. */}
      <Notice tone="info" message={t('sell.price.min_hint')} />
    </View>
  );
}
