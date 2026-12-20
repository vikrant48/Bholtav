import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useMyProfile } from '@/lib/profile';

/** Home tab: a greeting for now. TODO(Step 12 – Buy screens): listings near the user. */
export function HomeScreen() {
  const { t } = useI18n();
  const profile = useMyProfile();
  const name = profile.data?.displayName;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-1 justify-center gap-3 px-6">
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold text-text dark:text-text-dark"
        >
          {name === undefined ? t('app.name') : t('home.greeting', { name })}
        </Text>
        <Text className="text-base text-text-muted dark:text-text-muted-dark">
          {t('home.placeholder')}
        </Text>
      </View>
    </SafeAreaView>
  );
}
