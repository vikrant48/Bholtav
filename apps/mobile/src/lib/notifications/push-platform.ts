import type { PushChannel } from '@bholtav/validation';

/** The notification permission as the app sees it. */
export type PushPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface PushPermission {
  status: PushPermissionStatus;
  /** False when the system will not ask again (only the phone settings can turn it on). */
  canAskAgain: boolean;
}

/**
 * What the app needs from the phone's notification system (Step 16). The production one is
 * `expoPushPlatform` (expo-notifications); tests pass a fake through `AppServices.push`, or leave
 * it out (the app then works without push).
 */
export interface PushPlatform {
  getPermission: () => Promise<PushPermission>;
  /** Shows the system prompt (when it may still be shown) and returns the result. */
  requestPermission: () => Promise<PushPermission>;
  /**
   * The Expo push token of this installation, or null when push is not available here (a
   * simulator, or no EAS project ID configured).
   */
  getToken: () => Promise<string | null>;
  /** The system gave this installation a new push token: register it again. */
  onTokenChange: (listener: () => void) => () => void;
  /** The user tapped a notification; `data` is its untrusted payload. */
  onTap: (listener: (data: unknown) => void) => () => void;
  /** The payload of the notification whose tap opened the app (cold start), once; else null. */
  takeInitialTap: () => unknown;
  /** Decides whether a push arriving while the app is open shows a banner. */
  setForegroundFilter: (shouldShow: (data: unknown) => boolean) => () => void;
  /** Creates the Android notification channels (no-op on iOS). Names are in the UI language. */
  setupChannels: (names: Readonly<Record<PushChannel, string>>) => Promise<void>;
  /** The app icon badge. */
  setBadge: (count: number) => Promise<void>;
  /** Opens this app's page in the phone settings (to allow notifications after a refusal). */
  openSettings: () => Promise<void>;
}
