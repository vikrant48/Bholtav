import { useQuery } from '@tanstack/react-query';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchApiHealth } from '@/lib/api-health';

export interface HomeScreenProps {
  apiUrl: string;
}

export function HomeScreen({ apiUrl }: HomeScreenProps) {
  const health = useQuery({
    queryKey: ['api-health', apiUrl],
    queryFn: ({ signal }) => fetchApiHealth(apiUrl, signal),
  });

  let apiStatus = 'Checking API…';
  if (health.isSuccess) {
    apiStatus = `API: ${health.data.status}`;
  } else if (health.isError) {
    apiStatus = 'API: unreachable';
  }

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-gray-950">
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Text className="text-4xl font-bold text-gray-900 dark:text-gray-100">Bholtav</Text>
        <Text className="text-center text-base text-gray-600 dark:text-gray-400">
          Buy and sell used products near you.
        </Text>
        <Text testID="api-status" className="text-sm text-gray-500 dark:text-gray-400">
          {apiStatus}
        </Text>
      </View>
    </SafeAreaView>
  );
}
