import Constants from 'expo-constants';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { LanguageSelector } from '@/components/language-selector';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { SingleChoice } from '@/components/sell/choice-group';
import { SettingsPanel, SettingsRow, SettingsSection } from '@/components/settings-list';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { usePushNotifications } from '@/lib/notifications/push-context';
import { useSaveLanguagePreference } from '@/lib/profile';
import { THEME_PREFERENCES, useThemePreference } from '@/lib/theme-preference';

type Busy = 'sign-out' | 'sign-out-everywhere' | 'delete' | null;

/**
 * Settings (`/settings`): account (profile, password, Secure Pay), preferences (language, theme),
 * notifications, privacy and safety (blocked users), the app version, sign-out and account
 * deletion.
 */
export function SettingsScreen({
  onBack,
  onEditProfile,
  onChangePassword,
  onPayout,
  onNotificationSettings,
  onBlockedUsers,
}: {
  onBack?: () => void;
  onEditProfile: () => void;
  /** Shown only for accounts with a password. */
  onChangePassword?: () => void;
  /** Secure Pay setup (seller KYC). */
  onPayout?: () => void;
  onNotificationSettings?: () => void;
  onBlockedUsers?: () => void;
}) {
  const { t, language, setLanguage } = useI18n();
  const { preference, setPreference } = useThemePreference();
  const { user, signOut, signOutEverywhere, deleteAccount } = useAuth();
  const push = usePushNotifications();
  const readError = useApiErrorReader();
  const saveLanguagePreference = useSaveLanguagePreference();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const version = Constants.expoConfig?.version;

  const run = async (action: Exclude<Busy, null>, work: () => Promise<void>) => {
    setError(null);
    setBusy(action);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };

  const onSignOutEverywhere = () =>
    run('sign-out-everywhere', async () => {
      const result = await signOutEverywhere();
      if (!result.ok) setError(readError(result.error).message);
    });

  const onDelete = () =>
    run('delete', async () => {
      const result = await deleteAccount();
      if (result.status === 'deleted') {
        Alert.alert(t('account.deleted'));
      } else if (result.status === 'reauthentication-required') {
        Alert.alert(t('account.delete_reauth'));
      } else {
        setError(readError(result.error).message);
      }
    });

  const confirmDelete = () => {
    Alert.alert(t('account.delete_title'), t('account.delete_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('account.delete_confirm'),
        style: 'destructive',
        onPress: () => {
          void onDelete();
        },
      },
    ]);
  };

  return (
    <Screen>
      {onBack === undefined ? null : (
        <View className="flex-row">
          <Button label={t('common.back')} variant="ghost" onPress={onBack} />
        </View>
      )}
      <Heading title={t('settings.title')} />
      {error === null ? null : <Notice message={error} />}

      <SettingsSection title={t('settings.section.account')}>
        <SettingsRow label={t('account.edit_profile')} onPress={onEditProfile} />
        {onChangePassword === undefined || user?.hasPassword !== true ? null : (
          <SettingsRow label={t('settings.password.link')} onPress={onChangePassword} />
        )}
        {onPayout === undefined ? null : (
          <SettingsRow label={t('payout.link')} onPress={onPayout} />
        )}
      </SettingsSection>

      <SettingsSection title={t('settings.section.preferences')}>
        <SettingsPanel>
          <LanguageSelector
            label={t('account.language')}
            value={language}
            onChange={(next) => {
              setLanguage(next);
              saveLanguagePreference(next);
            }}
          />
        </SettingsPanel>
        <SettingsPanel>
          <SingleChoice
            label={t('settings.theme.label')}
            options={THEME_PREFERENCES.map((value) => ({
              value,
              label: t(`settings.theme.${value}`),
            }))}
            value={preference}
            onChange={(next) => {
              if (next !== null) setPreference(next);
            }}
          />
        </SettingsPanel>
      </SettingsSection>

      <SettingsSection title={t('settings.section.notifications')}>
        {onNotificationSettings === undefined ? null : (
          <SettingsRow label={t('settings.notifications.link')} onPress={onNotificationSettings} />
        )}
      </SettingsSection>

      <SettingsSection title={t('settings.section.privacy')}>
        {onBlockedUsers === undefined ? null : (
          <SettingsRow label={t('block.list.link')} onPress={onBlockedUsers} />
        )}
      </SettingsSection>

      {version === undefined ? null : (
        <SettingsSection title={t('settings.section.about')}>
          <SettingsRow label={t('settings.about.version')} value={version} />
        </SettingsSection>
      )}

      <View className="mt-2 gap-3">
        <Button
          label={t('account.sign_out')}
          variant="secondary"
          loading={busy === 'sign-out'}
          disabled={busy !== null}
          onPress={() => {
            // The server also clears the push token when the session ends; this is best effort.
            void run('sign-out', async () => {
              await push.unregister();
              await signOut();
            });
          }}
        />
        <Button
          label={t('account.sign_out_everywhere')}
          variant="secondary"
          loading={busy === 'sign-out-everywhere'}
          disabled={busy !== null}
          onPress={() => {
            void onSignOutEverywhere();
          }}
        />
        <Button
          label={t('account.delete')}
          variant="danger"
          loading={busy === 'delete'}
          disabled={busy !== null}
          onPress={confirmDelete}
        />
      </View>
    </Screen>
  );
}
