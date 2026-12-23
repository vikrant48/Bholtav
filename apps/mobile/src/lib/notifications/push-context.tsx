import { notificationsMarkRead } from '@bholtav/api-client';
import { isExpoPushToken } from '@bholtav/validation';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { PushPermissionSheet } from '@/components/notifications/push-permission-sheet';
import { useAuth } from '@/lib/auth/auth-context';
import { useChatRealtime } from '@/lib/chat/realtime-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { savedKeys, useUnreadCount } from '@/lib/saved/queries';
import { StorageKey } from '@/lib/secure-storage';
import { useServices } from '@/lib/services';
import { handlePushTap, shouldShowInForeground } from './push-data';
import type { PushPermission } from './push-platform';
import { registerPushToken, unregisterPushToken } from './queries';

/** The sign-out waits at most this long for the push token removal (the server clears it too). */
const UNREGISTER_TIMEOUT_MS = 3000;

export interface PushNotificationsValue {
  /** False when the app has no push platform (tests) – screens hide push-only controls. */
  available: boolean;
  /** The notification permission; null until read (or without a push platform). */
  permission: PushPermission | null;
  /** Asks for the permission (system prompt) and registers the push token when granted. */
  requestPermission: () => Promise<void>;
  /** Opens the phone settings for this app (after the permission was refused). */
  openSettings: () => void;
  /** Best effort, before signing out: removes this device's push token on the server. */
  unregister: () => Promise<void>;
}

const PushNotificationsContext = createContext<PushNotificationsValue>({
  available: false,
  permission: null,
  requestPermission: () => Promise.resolve(),
  openSettings: () => undefined,
  unregister: () => Promise.resolve(),
});

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Push notifications while signed in (Step 16, Expo): registers this installation's push token
 * with the API when the permission is granted (at start, after a token change and when the app
 * returns to the foreground), asks for the permission once with a short explainer, opens the
 * screen of a tapped push (also when the tap started the app), hides the banner of a chat push
 * for the chat on screen, keeps the app badge at the unread Alerts count and creates the Android
 * channels. Needs ChatRealtimeProvider above it.
 */
export function PushNotificationsProvider({ children }: { children: ReactNode }) {
  const { manager, storage, push: platform } = useServices();
  const { status, user } = useAuth();
  const { t } = useI18n();
  const { isConversationActive } = useChatRealtime();
  const queryClient = useQueryClient();
  const unread = useUnreadCount({ poll: false, enabled: platform !== undefined });
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [promptSeen, setPromptSeen] = useState<boolean | null>(null);
  const registered = useRef<string | null>(null);
  const signedIn = status === 'signed-in';
  const userId = user?.id ?? null;

  /** Reads the permission and, when granted, registers the token if it changed. */
  const sync = useCallback(async () => {
    if (platform === undefined) return;
    const current = await platform.getPermission();
    setPermission(current);
    if (current.status !== 'granted') return;
    const token = await platform.getToken();
    if (token === null || !isExpoPushToken(token) || registered.current === token) return;
    await registerPushToken(manager.client, token);
    registered.current = token;
  }, [platform, manager]);

  // Register while signed in: now, on token changes and back in the foreground.
  useEffect(() => {
    if (!signedIn || userId === null || platform === undefined) return;
    const run = () => {
      void sync().catch(() => undefined);
    };
    run();
    const unsubscribeToken = platform.onTokenChange(run);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') run();
    });
    return () => {
      unsubscribeToken();
      subscription.remove();
      registered.current = null;
    };
  }, [signedIn, userId, platform, sync]);

  // Whether the explainer was already shown on this device.
  useEffect(() => {
    let active = true;
    void storage
      .get(StorageKey.PushPromptSeen)
      .then((value) => value === '1')
      .catch(() => true)
      .then((seen) => {
        if (active) setPromptSeen(seen);
      });
    return () => {
      active = false;
    };
  }, [storage]);

  const openFromPush = useCallback(
    (raw: unknown) => {
      const data = handlePushTap(raw, (href) => {
        // After the current render, so the navigator is mounted on a cold start.
        setTimeout(() => {
          router.push(href);
        }, 0);
      });
      if (data?.notificationId === undefined) return;
      void notificationsMarkRead({
        client: manager.client,
        body: { ids: [data.notificationId] },
      })
        .then(() => queryClient.invalidateQueries({ queryKey: savedKeys.notifications }))
        .catch(() => undefined);
    },
    [manager, queryClient],
  );

  // Taps (only while signed in), including the one that started the app.
  useEffect(() => {
    if (!signedIn || platform === undefined) return;
    const initial = platform.takeInitialTap();
    if (initial !== null) openFromPush(initial);
    return platform.onTap(openFromPush);
  }, [signedIn, platform, openFromPush]);

  // No banner for a chat push of the chat on screen.
  useEffect(() => {
    if (platform === undefined) return;
    return platform.setForegroundFilter((data) =>
      shouldShowInForeground(data, isConversationActive),
    );
  }, [platform, isConversationActive]);

  // Android channels, named in the UI language.
  useEffect(() => {
    if (platform === undefined) return;
    void platform
      .setupChannels({
        messages: t('notifications.channel.messages'),
        offers: t('notifications.channel.offers'),
        alerts: t('notifications.channel.alerts'),
        orders: t('notifications.channel.orders'),
      })
      .catch(() => undefined);
  }, [platform, t]);

  // App icon badge = unread Alerts.
  useEffect(() => {
    if (platform === undefined) return;
    void platform.setBadge(signedIn ? unread : 0).catch(() => undefined);
  }, [platform, signedIn, unread]);

  const markPromptSeen = useCallback(() => {
    setPromptSeen(true);
    void storage.set(StorageKey.PushPromptSeen, '1').catch(() => undefined);
  }, [storage]);

  const requestPermission = useCallback(async () => {
    if (platform === undefined) return;
    try {
      const result = await platform.requestPermission();
      setPermission(result);
      if (result.status === 'granted') await sync();
    } catch {
      // Asked again from the settings screen.
    }
  }, [platform, sync]);

  const openSettings = useCallback(() => {
    void platform?.openSettings().catch(() => undefined);
  }, [platform]);

  const unregister = useCallback(async () => {
    if (registered.current === null) return;
    registered.current = null;
    await Promise.race([unregisterPushToken(manager.client), wait(UNREGISTER_TIMEOUT_MS)]).catch(
      () => undefined,
    );
  }, [manager]);

  const value = useMemo<PushNotificationsValue>(
    () => ({
      available: platform !== undefined,
      permission,
      requestPermission,
      openSettings,
      unregister,
    }),
    [platform, permission, requestPermission, openSettings, unregister],
  );

  const showPrompt =
    signedIn &&
    platform !== undefined &&
    promptSeen === false &&
    permission?.status === 'undetermined' &&
    permission.canAskAgain;

  return (
    <PushNotificationsContext value={value}>
      {children}
      {showPrompt ? (
        <PushPermissionSheet
          onAllow={() => {
            markPromptSeen();
            void requestPermission();
          }}
          onLater={markPromptSeen}
        />
      ) : null}
    </PushNotificationsContext>
  );
}

export function usePushNotifications(): PushNotificationsValue {
  return useContext(PushNotificationsContext);
}
