import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';

/** A tab whose feature comes in a later step (Search, Sell, Chats). */
export function PlaceholderScreen({
  titleKey,
  bodyKey,
}: {
  titleKey: AppMessageKey;
  bodyKey: AppMessageKey;
}) {
  const { t } = useI18n();
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-1 justify-center gap-3 px-6">
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold text-text dark:text-text-dark"
        >
          {t(titleKey)}
        </Text>
        <Text className="text-base text-text-muted dark:text-text-muted-dark">{t(bodyKey)}</Text>
      </View>
    </SafeAreaView>
  );
}
