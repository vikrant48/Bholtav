import type { TrustBadge, TrustSummary } from '@bholtav/validation';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { badgeChips, completedSalesText, ratingText, responseTimeText } from '@/lib/trust/format';
import { InfoTip } from '@/components/info-tip';

/** The Trust Score ("82/100"), or "New" until the first completed deal. */
export function TrustScore({ summary }: { summary: TrustSummary }) {
  const { t } = useI18n();
  if (summary.isNew || summary.score === null) {
    return (
      <View testID="trust-new" className="flex-row items-center gap-2">
        <Text className="rounded-full bg-info px-2 py-0.5 text-xs font-semibold text-on-info dark:bg-info-dark dark:text-on-info-dark">
          {t('trust.new')}
        </Text>
        <InfoTip text={t('trust.new.explanation')} title={t('trust.new')} />
      </View>
    );
  }
  return (
    <View
      testID="trust-score"
      accessible
      accessibilityLabel={t('trust.score.a11y', { score: summary.score })}
      className="flex-row items-baseline gap-2"
    >
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {t('trust.score.label')}
      </Text>
      <Text className="text-lg font-bold text-primary dark:text-primary-dark">
        {t('trust.score.value', { score: summary.score })}
      </Text>
    </View>
  );
}

/**
 * The badges as chips. Each has an accessible name and its explanation as the hint; tapping one
 * shows the explanation under the chips.
 */
export function TrustBadges({ badges }: { badges: readonly TrustBadge[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<TrustBadge | null>(null);
  if (badges.length === 0) return null;
  return (
    <View className="gap-1">
      <View testID="trust-badges" className="flex-row flex-wrap gap-1.5">
        {badges.map((badge) => (
          <Pressable
            key={badge}
            testID={`trust-badge-${badge}`}
            accessibilityRole="button"
            accessibilityLabel={t(`trust.badge.${badge}`)}
            accessibilityHint={t(`trust.badge.${badge}.help`)}
            accessibilityState={{ expanded: open === badge }}
            onPress={() => {
              setOpen((current) => (current === badge ? null : badge));
            }}
            className="rounded-full bg-success px-2 py-0.5 active:opacity-80 dark:bg-success-dark"
          >
            <Text className="text-xs font-medium text-on-success dark:text-on-success-dark">
              ✓ {t(`trust.badge.${badge}`)}
            </Text>
          </Pressable>
        ))}
      </View>
      {open === null ? null : (
        <Text
          accessibilityLiveRegion="polite"
          className="text-xs text-text-muted dark:text-text-muted-dark"
        >
          {t(`trust.badge.${open}.help`)}
        </Text>
      )}
    </View>
  );
}

/** Rating average and count, completed sales and the response time bucket. */
export function TrustStats({ summary }: { summary: TrustSummary }) {
  const { t, language } = useI18n();
  const responseTime = responseTimeText(summary, t);
  const rating = ratingText(summary, t, language);
  return (
    <View testID="trust-stats" className="gap-0.5">
      <Text testID="trust-rating" className="text-sm text-text dark:text-text-dark">
        {[rating, completedSalesText(summary.completedSales, t)].join(' · ')}
      </Text>
      {responseTime === null ? null : (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">{responseTime}</Text>
      )}
    </View>
  );
}

/** Score (or "New"), badges and stats: the trust part of the seller card and the profile. */
export function TrustSummaryView({ summary }: { summary: TrustSummary }) {
  return (
    <View testID="trust-summary" className="gap-2">
      <TrustScore summary={summary} />
      <TrustBadges badges={badgeChips(summary)} />
      <TrustStats summary={summary} />
    </View>
  );
}
