import type { Client } from '@bholtav/api-client';
import { healthGetHealthOptions } from '@bholtav/api-client/react-query';
import { useQuery } from '@tanstack/react-query';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export interface HomeScreenProps {
  /** API client to use (tests pass their own). */
  client: Client;
}

export function HomeScreen({ client }: HomeScreenProps) {
  const health = useQuery(healthGetHealthOptions({ client }));

  let apiStatus = 'Checking API…';
  if (health.isSuccess) {
    apiStatus = `API: ${health.data.status}`;
  } else if (health.isError) {
    apiStatus = 'API: unreachable';
  }

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Text className="text-4xl font-bold text-text dark:text-text-dark">Bholtav</Text>
        <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
          Buy and sell used products near you.
        </Text>
        <Text testID="api-status" className="text-sm text-text-muted dark:text-text-muted-dark">
          {apiStatus}
        </Text>
      </View>
    </SafeAreaView>
  );
}
