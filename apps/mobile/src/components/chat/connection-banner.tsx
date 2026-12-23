import { Text, View } from 'react-native';
import { useChatRealtime } from '@/lib/chat/realtime-context';
import { useI18n } from '@/lib/i18n/i18n-context';

const TEXT_KEY = {
  connecting: 'chat.connection.connecting',
  reconnecting: 'chat.connection.reconnecting',
  offline: 'chat.connection.offline',
} as const;

/** "Connecting…" / "Reconnecting…" / offline notice while the realtime connection is down. */
export function ConnectionBanner() {
  const { t } = useI18n();
  const { state } = useChatRealtime();
  if (state === 'connected' || state === 'idle') return null;
  return (
    <View
      testID="chat-connection"
      accessibilityLiveRegion="polite"
      className="bg-info px-4 py-2 dark:bg-info-dark"
    >
      <Text className="text-center text-sm text-on-info dark:text-on-info-dark">
        {t(TEXT_KEY[state])}
      </Text>
    </View>
  );
}
