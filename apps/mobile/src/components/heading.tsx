import { Text, View } from 'react-native';
import { InfoTip } from '@/components/info-tip';

/**
 * Page title (a header for screen readers) with an optional subtitle. `info` adds an (i) icon after
 * the title that opens longer help text in a popup.
 */
export function Heading({
  title,
  subtitle,
  info,
}: {
  title: string;
  subtitle?: string | undefined;
  info?: string | undefined;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Text
          accessibilityRole="header"
          className="shrink text-3xl font-bold text-text dark:text-text-dark"
        >
          {title}
        </Text>
        {info === undefined ? null : <InfoTip text={info} title={title} />}
      </View>
      {subtitle === undefined ? null : (
        <Text className="text-base text-text-muted dark:text-text-muted-dark">{subtitle}</Text>
      )}
    </View>
  );
}
