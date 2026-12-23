import { Tabs } from 'expo-router';
import { type ColorValue, View } from 'react-native';
import { useChatUnreadCount } from '@/lib/chat/queries';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useUnreadCount } from '@/lib/saved/queries';
import { useThemeColors } from '@/lib/theme';
import { useProfileLanguage } from '@/lib/use-profile-language';

/**
 * A simple dot marks the active tab.
 * TODO(Step 12 – Buy screens): real tab icons (needs an icon set, e.g. @expo/vector-icons).
 */
function TabDot({ color, focused }: { color: ColorValue; focused: boolean }) {
  return (
    <View style={{ backgroundColor: color, width: focused ? 20 : 8, height: 8, borderRadius: 4 }} />
  );
}

export default function TabsLayout() {
  const { t } = useI18n();
  const colors = useThemeColors();
  useProfileLanguage();
  // Unread alerts show on the Profile tab (Alerts is reached from Profile and the Home header).
  const unread = useUnreadCount();
  // Unread chat messages show on the Chats tab (kept live by the realtime connection).
  const unreadChats = useChatUnreadCount();

  const tabIcon = ({ color, focused }: { color: ColorValue; focused: boolean }) => (
    <TabDot color={color} focused={focused} />
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        tabBarIcon: tabIcon,
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.home') }} />
      <Tabs.Screen name="search" options={{ title: t('tabs.search') }} />
      <Tabs.Screen name="sell" options={{ title: t('tabs.sell') }} />
      <Tabs.Screen
        name="chats"
        options={{
          title: t('tabs.chats'),
          ...(unreadChats > 0
            ? {
                tabBarBadge: unreadChats > 99 ? '99+' : unreadChats,
                tabBarAccessibilityLabel: t('chat.unread_label', { count: unreadChats }),
              }
            : {}),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          ...(unread > 0 ? { tabBarBadge: unread > 99 ? '99+' : unread } : {}),
        }}
      />
    </Tabs>
  );
}
