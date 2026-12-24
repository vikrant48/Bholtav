import { PUSH_CHANNELS, type PushChannel } from '@bholtav/validation';
import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Linking, Platform } from 'react-native';
import { env } from '@/lib/env';
import { parsePushData } from './push-data';
import type { PushPermission, PushPlatform } from './push-platform';

/** Channels whose pushes are urgent (heads-up on Android). */
const HIGH_IMPORTANCE: ReadonlySet<PushChannel> = new Set(['messages', 'offers', 'orders']);

function toPermission(response: Notifications.NotificationPermissionsStatus): PushPermission {
  const status =
    response.status === Notifications.PermissionStatus.GRANTED
      ? 'granted'
      : response.status === Notifications.PermissionStatus.DENIED
        ? 'denied'
        : 'undetermined';
  return { status, canAskAgain: response.canAskAgain };
}

/** The EAS project ID: from the app config (`extra.eas.projectId`) or EXPO_PUBLIC_EAS_PROJECT_ID. */
function easProjectId(): string | null {
  const extra: unknown = Constants.expoConfig?.extra;
  if (typeof extra === 'object' && extra !== null && 'eas' in extra) {
    const eas: unknown = extra.eas;
    if (typeof eas === 'object' && eas !== null && 'projectId' in eas) {
      const id: unknown = eas.projectId;
      if (typeof id === 'string' && id !== '') return id;
    }
  }
  return env.EXPO_PUBLIC_EAS_PROJECT_ID ?? null;
}

function dataOf(notification: Notifications.Notification): unknown {
  return notification.request.content.data;
}

/** Removes older notifications of the same chat or negotiation, so only the newest one stays. */
async function dismissOlderOfSameConversation(
  notification: Notifications.Notification,
): Promise<void> {
  const conversationId = parsePushData(dataOf(notification))?.conversationId;
  if (conversationId === undefined) return;
  const presented = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    presented
      .filter(
        (other) =>
          other.request.identifier !== notification.request.identifier &&
          parsePushData(dataOf(other))?.conversationId === conversationId,
      )
      .map((other) => Notifications.dismissNotificationAsync(other.request.identifier)),
  );
}

let warnedNoProjectId = false;

/**
 * Expo Go on Android has no remote push since SDK 53: its push-token functions throw. The app then
 * runs without push (the Alerts list still works); development and store builds have push.
 */
const PUSH_UNAVAILABLE = Platform.OS === 'android' && isRunningInExpoGo();

/** The production push platform: expo-notifications (FCM on Android, APNs on iOS, via Expo). */
export const expoPushPlatform: PushPlatform = {
  getPermission: async () => toPermission(await Notifications.getPermissionsAsync()),

  requestPermission: async () =>
    toPermission(
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      }),
    ),

  getToken: async () => {
    // Simulators cannot receive pushes; Expo Go on Android has no push at all.
    if (!Device.isDevice || PUSH_UNAVAILABLE) return null;
    const projectId = easProjectId();
    if (projectId === null) {
      // TODO(Step 24): set the EAS project ID (app config `extra.eas.projectId`) for store builds.
      if (__DEV__ && !warnedNoProjectId) {
        warnedNoProjectId = true;
        console.warn(
          'Push notifications are off: no EAS project ID (extra.eas.projectId or EXPO_PUBLIC_EAS_PROJECT_ID).',
        );
      }
      return null;
    }
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token.data;
  },

  onTokenChange: (listener) => {
    if (PUSH_UNAVAILABLE) {
      return () => undefined;
    }
    const subscription = Notifications.addPushTokenListener(() => {
      listener();
    });
    return () => {
      subscription.remove();
    };
  },

  onTap: (listener) => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      listener(dataOf(response.notification));
    });
    return () => {
      subscription.remove();
    };
  },

  takeInitialTap: () => {
    const response = Notifications.getLastNotificationResponse();
    if (response === null) return null;
    Notifications.clearLastNotificationResponse();
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
    return dataOf(response.notification);
  },

  setForegroundFilter: (shouldShow) => {
    Notifications.setNotificationHandler({
      handleNotification: (notification) => {
        const show = shouldShow(dataOf(notification));
        if (show) void dismissOlderOfSameConversation(notification).catch(() => undefined);
        return Promise.resolve({
          shouldShowBanner: show,
          shouldShowList: show,
          shouldPlaySound: show,
          shouldSetBadge: false,
        });
      },
    });
    return () => {
      Notifications.setNotificationHandler(null);
    };
  },

  setupChannels: async (names) => {
    if (Platform.OS !== 'android') return;
    await Promise.all(
      PUSH_CHANNELS.map((channel) =>
        Notifications.setNotificationChannelAsync(channel, {
          name: names[channel],
          importance: HIGH_IMPORTANCE.has(channel)
            ? AndroidImportance.HIGH
            : AndroidImportance.DEFAULT,
          sound: 'default',
        }),
      ),
    );
  },

  setBadge: async (count) => {
    await Notifications.setBadgeCountAsync(count);
  },

  openSettings: () => Linking.openSettings(),
};
