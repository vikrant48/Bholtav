import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { openListing } from '@/lib/navigation';
import { savedKeys } from '@/lib/saved/queries';
import { HomeScreen } from '@/screens/home-screen';

export default function HomeRoute() {
  const queryClient = useQueryClient();
  // Coming back to Home: fresh unread count and recently viewed (they change on other screens).
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: savedKeys.unreadCount });
      void queryClient.invalidateQueries({ queryKey: savedKeys.recentlyViewed });
    }, [queryClient]),
  );
  return (
    <HomeScreen
      onSearch={(params) => {
        router.navigate({ pathname: '/search', params: params ?? {} });
      }}
      onOpenCategory={(slug) => {
        router.push({ pathname: '/c/[slug]', params: { slug } });
      }}
      onOpenListing={openListing}
      onOpenAlerts={() => {
        router.push('/alerts');
      }}
      onOpenRecentlyViewed={() => {
        router.push('/recently-viewed');
      }}
    />
  );
}
