import type { NotificationSettings, QuietHours } from '@bholtav/api-client';
import {
  isValidTimeZone,
  MINUTES_PER_DAY,
  type SupportedLanguage,
  ValidationMessage,
} from '@bholtav/validation';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import type { ChoiceOption } from '@/components/sell/choice-group';
import { OptionPicker } from '@/components/sell/option-picker';
import { useApiErrorReader } from '@/lib/api-error';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';
import { usePushNotifications } from '@/lib/notifications/push-context';
import {
  useNotificationSettings,
  useUpdateNotificationSettings,
} from '@/lib/notifications/queries';
import { useThemeColors } from '@/lib/theme';

type PushKey = keyof NotificationSettings['push'];

/** The push switches, in screen order, with their text keys. */
const CATEGORIES: readonly { key: PushKey; title: AppMessageKey; description: AppMessageKey }[] = [
  {
    key: 'messages',
    title: 'settings.notifications.category.messages.title',
    description: 'settings.notifications.category.messages.description',
  },
  {
    key: 'offers',
    title: 'settings.notifications.category.offers.title',
    description: 'settings.notifications.category.offers.description',
  },
  {
    key: 'savedSearches',
    title: 'settings.notifications.category.saved_searches.title',
    description: 'settings.notifications.category.saved_searches.description',
  },
  {
    key: 'priceDrops',
    title: 'settings.notifications.category.price_drops.title',
    description: 'settings.notifications.category.price_drops.description',
  },
  {
    key: 'orders',
    title: 'settings.notifications.category.orders.title',
    description: 'settings.notifications.category.orders.description',
  },
  {
    key: 'listings',
    title: 'settings.notifications.category.listings.title',
    description: 'settings.notifications.category.listings.description',
  },
];

/** Quiet hour choices: every 30 minutes. */
const TIME_STEP_MINUTES = 30;

/** "10:00 pm" / "22:00" for minutes after midnight, in the UI language. */
export function formatMinuteOfDay(minute: number, language: SupportedLanguage): string {
  const date = new Date(Date.UTC(2000, 0, 1, Math.floor(minute / 60), minute % 60));
  return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

function timeOptions(language: SupportedLanguage, current: number): ChoiceOption<string>[] {
  const minutes = new Set<number>();
  for (let minute = 0; minute < MINUTES_PER_DAY; minute += TIME_STEP_MINUTES) minutes.add(minute);
  // A time set on the website may be off the 30-minute grid.
  minutes.add(current);
  return [...minutes]
    .sort((a, b) => a - b)
    .map((minute) => ({ value: String(minute), label: formatMinuteOfDay(minute, language) }));
}

/** The phone's time zone, when the runtime knows it. */
function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(zone) ? zone : null;
  } catch {
    return null;
  }
}

function SwitchRow({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const colors = useThemeColors();
  return (
    <View className="min-h-12 flex-row items-center justify-between gap-3">
      <View className="flex-1 gap-0.5">
        <Text className="text-base text-text dark:text-text-dark">{title}</Text>
        {description === undefined ? null : (
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">{description}</Text>
        )}
      </View>
      <Switch
        accessibilityLabel={title}
        accessibilityHint={description}
        value={value}
        trackColor={{ true: colors.primary, false: colors.border }}
        onValueChange={onChange}
      />
    </View>
  );
}

function PermissionBlock() {
  const { t } = useI18n();
  const { available, permission, requestPermission, openSettings } = usePushNotifications();
  if (!available || permission === null || permission.status === 'granted') return null;
  const canAsk = permission.status === 'undetermined' && permission.canAskAgain;
  return (
    <View className="gap-3">
      <Notice
        tone="info"
        message={
          canAsk
            ? t('settings.notifications.permission_needed')
            : t('settings.notifications.permission_denied')
        }
      />
      {canAsk ? (
        <Button
          label={t('notifications.permission.allow')}
          onPress={() => {
            void requestPermission();
          }}
        />
      ) : (
        <Button
          label={t('settings.notifications.open_settings')}
          variant="secondary"
          onPress={openSettings}
        />
      )}
    </View>
  );
}

/**
 * Notification settings (Step 16): push on/off per category, and quiet hours (no pushes during
 * a daily window in the user's time zone; the Alerts list still shows everything). Every change
 * is saved at once. Shows the permission state with a way to turn it on.
 */
export function NotificationSettingsScreen({ onBack }: { onBack?: () => void }) {
  const { t, language, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const settings = useNotificationSettings();
  const update = useUpdateNotificationSettings();
  const [error, setError] = useState<string | null>(null);

  if (settings.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (settings.isError) {
    return (
      <CenteredMessage
        message={readError(settings.error).message}
        actionLabel={t('common.retry')}
        onAction={() => {
          void settings.refetch();
        }}
      />
    );
  }

  const { push, quietHours } = settings.data;
  const save = (change: Parameters<typeof update.mutate>[0]) => {
    setError(null);
    update.mutate(change, {
      onError: (cause) => {
        setError(readError(cause).message);
      },
    });
  };
  const saveQuietHours = (next: QuietHours) => {
    if (next.startMinute === next.endMinute) {
      setError(translateCode(ValidationMessage.QuietHoursInvalid));
      return;
    }
    save({ quietHours: next });
  };
  const phoneZone = deviceTimeZone();

  return (
    <Screen testID="notification-settings">
      {onBack === undefined ? null : (
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onBack} />
        </View>
      )}
      <Heading
        title={t('settings.notifications.title')}
        subtitle={t('settings.notifications.intro')}
      />
      {error === null ? null : <Notice message={error} />}
      <PermissionBlock />

      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {t('settings.notifications.push_section')}
      </Text>
      {CATEGORIES.map((category) => (
        <SwitchRow
          key={category.key}
          title={t(category.title)}
          description={t(category.description)}
          value={push[category.key]}
          onChange={(value) => {
            save({ push: { [category.key]: value } });
          }}
        />
      ))}

      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {t('settings.notifications.quiet_hours.title')}
      </Text>
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {t('settings.notifications.quiet_hours.description')}
      </Text>
      <SwitchRow
        title={t('settings.notifications.quiet_hours.enabled')}
        value={quietHours.enabled}
        onChange={(enabled) => {
          saveQuietHours({ ...quietHours, enabled });
        }}
      />
      {quietHours.enabled ? (
        <View className="gap-4">
          <OptionPicker
            label={t('settings.notifications.quiet_hours.from')}
            options={timeOptions(language, quietHours.startMinute)}
            value={String(quietHours.startMinute)}
            onChange={(value) => {
              if (value !== null) saveQuietHours({ ...quietHours, startMinute: Number(value) });
            }}
          />
          <OptionPicker
            label={t('settings.notifications.quiet_hours.to')}
            options={timeOptions(language, quietHours.endMinute)}
            value={String(quietHours.endMinute)}
            onChange={(value) => {
              if (value !== null) saveQuietHours({ ...quietHours, endMinute: Number(value) });
            }}
          />
          <View className="gap-1">
            <Text className="text-sm font-medium text-text dark:text-text-dark">
              {t('settings.notifications.quiet_hours.timezone')}
            </Text>
            <Text className="text-base text-text dark:text-text-dark">{quietHours.timezone}</Text>
          </View>
          {phoneZone === null || phoneZone === quietHours.timezone ? null : (
            <Button
              label={t('settings.notifications.quiet_hours.use_phone_timezone', {
                zone: phoneZone,
              })}
              variant="secondary"
              onPress={() => {
                saveQuietHours({ ...quietHours, timezone: phoneZone });
              }}
            />
          )}
        </View>
      ) : null}
    </Screen>
  );
}
