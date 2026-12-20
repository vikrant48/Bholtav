import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from './button';

/** A full-screen message with an optional action (loading, offline, load errors). */
export function CenteredMessage({
  message,
  loading = false,
  actionLabel,
  onAction,
}: {
  message: string;
  loading?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-1 items-center justify-center gap-4 px-6">
        {loading ? <ActivityIndicator size="large" /> : null}
        <Text
          accessibilityLiveRegion="polite"
          className="text-center text-base text-text dark:text-text-dark"
        >
          {message}
        </Text>
        {actionLabel !== undefined && onAction !== undefined ? (
          <View className="w-full">
            <Button label={actionLabel} onPress={onAction} />
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
