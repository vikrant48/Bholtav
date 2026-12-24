import { Text, View } from 'react-native';
import { TrustBadges, TrustScore } from '@/components/trust/trust-summary';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText } from '@/lib/offers/format';
import { badgeChips, trustComponentRows } from '@/lib/trust/format';
import { useMyTrust } from '@/lib/trust/queries';

/**
 * The signed-in user's own Trust Score on the account screen: the score (also while others still
 * see "New"), badges, the points per part and what would raise the score (GET /v1/me/trust).
 * Shows nothing while loading or when it cannot be read (the rest of the screen still works).
 */
export function MyTrustCard() {
  const { t, language } = useI18n();
  const trust = useMyTrust();
  if (trust.data === undefined) return null;
  const { summary, score, components, hints, computedAt } = trust.data;
  return (
    <View
      testID="my-trust"
      className="gap-3 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark"
    >
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {t('trust.mine.title')}
      </Text>
      {score !== null && !summary.isNew ? (
        <TrustScore summary={summary} />
      ) : (
        <Text className="text-sm text-text dark:text-text-dark">
          {score === null ? t('trust.mine.pending') : t('trust.mine.new_hint', { score })}
        </Text>
      )}
      <TrustBadges badges={badgeChips(summary)} />
      {components === null ? null : (
        <View testID="my-trust-components" className="gap-1">
          {trustComponentRows(components).map((row) => (
            <View key={row.key} className="flex-row justify-between gap-3">
              <Text className="flex-1 text-sm text-text dark:text-text-dark">
                {t(`trust.component.${row.key}`)}
              </Text>
              <Text className="text-sm text-text-muted dark:text-text-muted-dark">
                {row.max === null
                  ? String(row.points)
                  : t('trust.component.points', { points: row.points, max: row.max })}
              </Text>
            </View>
          ))}
        </View>
      )}
      <View testID="my-trust-hints" className="gap-1">
        <Text className="text-sm font-semibold text-text dark:text-text-dark">
          {hints.length === 0 ? t('trust.mine.all_done') : t('trust.mine.improve')}
        </Text>
        {hints.map((hint) => (
          <Text key={hint} className="text-sm text-text dark:text-text-dark">
            • {t(`trust.hint.${hint}`)}
          </Text>
        ))}
      </View>
      <Text className="text-xs text-text-muted dark:text-text-muted-dark">
        {t('trust.explanation')}
      </Text>
      {computedAt === null ? null : (
        <Text className="text-xs text-text-muted dark:text-text-muted-dark">
          {t('trust.mine.updated', { time: deadlineText(computedAt, language) })}
        </Text>
      )}
    </View>
  );
}
