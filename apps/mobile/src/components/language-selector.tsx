import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '@bholtav/validation';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

/**
 * One choice per supported language, each written in its own language (`language.<code>`), so a
 * new language appears here once its translations exist.
 */
export function LanguageSelector({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SupportedLanguage;
  onChange: (language: SupportedLanguage) => void;
}) {
  const { translateCode } = useI18n();
  return (
    <View className="gap-2">
      <Text className="text-sm font-medium text-text dark:text-text-dark">{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row gap-3">
        {SUPPORTED_LANGUAGES.map((language) => {
          const selected = language === value;
          return (
            <Pressable
              key={language}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => {
                onChange(language);
              }}
              className={`min-h-12 flex-1 items-center justify-center rounded-lg border px-3 ${
                selected
                  ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
                  : 'border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark'
              }`}
            >
              <Text
                className={`text-base font-semibold ${
                  selected
                    ? 'text-on-primary dark:text-on-primary-dark'
                    : 'text-text dark:text-text-dark'
                }`}
              >
                {translateCode(`language.${language}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
