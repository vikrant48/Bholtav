import { useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';

const slides: readonly { title: AppMessageKey; body: AppMessageKey }[] = [
  { title: 'onboarding.slide1.title', body: 'onboarding.slide1.body' },
  { title: 'onboarding.slide2.title', body: 'onboarding.slide2.body' },
  { title: 'onboarding.slide3.title', body: 'onboarding.slide3.body' },
];

/** Three intro slides, shown once per installation. `onDone` runs on Skip or Get started. */
export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const slide = slides[index];
  if (slide === undefined) return null;
  const isLast = index === slides.length - 1;

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-row justify-end px-4 pt-2">
        {isLast ? null : (
          <View className="w-32">
            <Button label={t('onboarding.skip')} variant="ghost" onPress={onDone} />
          </View>
        )}
      </View>
      <View className="flex-1 justify-center gap-4 px-6">
        <Text
          accessibilityRole="header"
          className="text-3xl font-bold text-text dark:text-text-dark"
        >
          {t(slide.title)}
        </Text>
        <Text className="text-lg text-text-muted dark:text-text-muted-dark">{t(slide.body)}</Text>
      </View>
      <View className="gap-6 px-6 pb-8">
        <View
          accessible
          accessibilityLabel={t('onboarding.progress', {
            current: index + 1,
            total: slides.length,
          })}
          className="flex-row justify-center gap-2"
        >
          {slides.map((item, i) => (
            <View
              key={item.title}
              className={`h-2 rounded-full ${
                i === index
                  ? 'w-6 bg-primary dark:bg-primary-dark'
                  : 'w-2 bg-border-strong dark:bg-border-strong-dark'
              }`}
            />
          ))}
        </View>
        <Button
          label={isLast ? t('onboarding.get_started') : t('onboarding.next')}
          onPress={() => {
            if (isLast) onDone();
            else setIndex(index + 1);
          }}
        />
      </View>
    </SafeAreaView>
  );
}
