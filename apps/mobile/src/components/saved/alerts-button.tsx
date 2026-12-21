import { Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useUnreadCount } from '@/lib/saved/queries';

/** Unread counts above this show as "99+". */
const MAX_SHOWN = 99;

/**
 * The header entry to the Alerts screen, with the unread count as a badge (polled every minute
 * while shown).
 */
export function AlertsButton({ onPress }: { onPress: () => void }) {
  const { t } = useI18n();
  const unread = useUnreadCount();
  const shown = unread > MAX_SHOWN ? `${String(MAX_SHOWN)}+` : String(unread);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        unread > 0 ? t('alerts.unread_label', { count: unread }) : t('nav.alerts')
      }
      testID="alerts-button"
      onPress={onPress}
      className="min-h-11 flex-row items-center gap-1 rounded-full border border-border-strong bg-surface px-3 active:opacity-70 dark:border-border-strong-dark dark:bg-surface-dark"
    >
      <Text className="text-sm font-medium text-text dark:text-text-dark">{t('nav.alerts')}</Text>
      {unread > 0 ? (
        <View className="min-w-5 items-center rounded-full bg-danger px-1.5 dark:bg-danger-dark">
          <Text className="text-xs font-bold text-on-danger dark:text-on-danger-dark">{shown}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
