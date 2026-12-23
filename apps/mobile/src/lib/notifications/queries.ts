import {
  type Client,
  type NotificationSettings,
  notificationSettingsGet,
  notificationSettingsUpdate,
  pushTokensRegister,
  pushTokensUnregister,
  type UpdateNotificationSettingsRequest,
} from '@bholtav/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { unwrap, unwrapEmpty } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

export const notificationKeys = {
  settings: ['me', 'notification-settings'] as const,
};

/** The caller's notification settings (the API answers the defaults until they are changed). */
export function useNotificationSettings() {
  const { manager } = useServices();
  return useQuery({
    queryKey: notificationKeys.settings,
    queryFn: (): Promise<NotificationSettings> =>
      unwrap(notificationSettingsGet({ client: manager.client })),
    enabled: useAuth().status === 'signed-in',
  });
}

/** The settings with a partial change applied (what the API will answer). */
export function withSettingsChange(
  current: NotificationSettings,
  change: UpdateNotificationSettingsRequest,
): NotificationSettings {
  return {
    push: { ...current.push, ...change.push },
    quietHours: change.quietHours ?? current.quietHours,
  };
}

/**
 * Saves a partial change. The switches move at once (optimistic) and go back if the API refuses;
 * the cache then takes the server's merged settings.
 */
export function useUpdateNotificationSettings() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateNotificationSettingsRequest) =>
      unwrap(notificationSettingsUpdate({ client: manager.client, body })),
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.settings });
      const previous = queryClient.getQueryData<NotificationSettings>(notificationKeys.settings);
      if (previous !== undefined) {
        queryClient.setQueryData(notificationKeys.settings, withSettingsChange(previous, change));
      }
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(notificationKeys.settings, context.previous);
      }
    },
    onSuccess: (settings) => {
      queryClient.setQueryData<NotificationSettings>(notificationKeys.settings, settings);
    },
  });
}

/** Sends this installation's Expo push token for the signed-in device. */
export function registerPushToken(client: Client, token: string): Promise<void> {
  return unwrapEmpty(pushTokensRegister({ client, body: { token } }));
}

/** Removes the push token from the signed-in device. */
export function unregisterPushToken(client: Client): Promise<void> {
  return unwrapEmpty(pushTokensUnregister({ client }));
}
