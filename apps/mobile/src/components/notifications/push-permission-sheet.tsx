import { Text } from 'react-native';
import { Button } from '@/components/button';
import { SheetFrame } from '@/components/offers/sheet-frame';
import { useI18n } from '@/lib/i18n/i18n-context';

/**
 * Explains push notifications before the system prompt (shown once per device). "Turn on" shows
 * the system prompt; "Not now" closes it (the settings screen can ask later).
 */
export function PushPermissionSheet({
  onAllow,
  onLater,
}: {
  onAllow: () => void;
  onLater: () => void;
}) {
  const { t } = useI18n();
  return (
    <SheetFrame title={t('notifications.permission.title')} onClose={onLater} testID="push-prompt">
      <Text className="text-base text-text dark:text-text-dark">
        {t('notifications.permission.body')}
      </Text>
      <Button label={t('notifications.permission.allow')} onPress={onAllow} />
      <Button label={t('notifications.permission.later')} variant="ghost" onPress={onLater} />
    </SheetFrame>
  );
}
