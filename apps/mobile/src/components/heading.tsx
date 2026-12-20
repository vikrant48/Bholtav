import { Text, View } from 'react-native';

/** Page title (a header for screen readers) with an optional subtitle. */
export function Heading({ title, subtitle }: { title: string; subtitle?: string | undefined }) {
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="text-3xl font-bold text-text dark:text-text-dark">
        {title}
      </Text>
      {subtitle === undefined ? null : (
        <Text className="text-base text-text-muted dark:text-text-muted-dark">{subtitle}</Text>
      )}
    </View>
  );
}
