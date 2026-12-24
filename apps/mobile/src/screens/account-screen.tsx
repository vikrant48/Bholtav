import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { LanguageSelector } from '@/components/language-selector';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { MyTrustCard } from '@/components/trust/my-trust-card';
import { useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { usePushNotifications } from '@/lib/notifications/push-context';
import { formatIndianMobile } from '@/lib/phone-format';
import { useSaveLanguagePreference } from '@/lib/profile';
import { useUnreadCount } from '@/lib/saved/queries';

type Busy = 'sign-out' | 'sign-out-everywhere' | 'delete' | null;

/**
 * Profile tab: who is signed in, the own Trust Score with how to raise it, profile edit, My listings, My orders, Secure Pay setup,
 * favourites, saved searches, alerts, recently viewed, notification settings, blocked users,
 * language, sign-out
 * and account deletion.
 */
export function AccountScreen({
  onEditProfile,
  onMyListings,
  onMyOrders,
  onPayout,
  onFavorites,
  onSavedSearches,
  onAlerts,
  onRecentlyViewed,
  onNotificationSettings,
  onBlockedUsers,
}: {
  onEditProfile: () => void;
  onMyListings?: () => void;
  onMyOrders?: () => void;
  /** Secure Pay setup (seller KYC). */
  onPayout?: () => void;
  onFavorites?: () => void;
  onSavedSearches?: () => void;
  onAlerts?: () => void;
  onRecentlyViewed?: () => void;
  onNotificationSettings?: () => void;
  /** The blocked users list (Step 19). */
  onBlockedUsers?: () => void;
}) {
  const unread = useUnreadCount();
  const { t, language, setLanguage } = useI18n();
  const { user, signOut, signOutEverywhere, deleteAccount } = useAuth();
  const push = usePushNotifications();
  const readError = useApiErrorReader();
  const saveLanguagePreference = useSaveLanguagePreference();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);

  const phone = user?.phone ?? null;
  const identity = phone === null ? (user?.email ?? '') : formatIndianMobile(phone);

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
      <Heading title={t('tabs.profile')} />
      <Text className="text-base text-text-muted dark:text-text-muted-dark">
        {t('account.signed_in_as', { identity })}
      </Text>
      {error === null ? null : <Notice message={error} />}
      <MyTrustCard />

      <Button label={t('account.edit_profile')} variant="secondary" onPress={onEditProfile} />
      {onMyListings === undefined ? null : (
        <Button label={t('myListings.title')} variant="secondary" onPress={onMyListings} />
      )}
      {onMyOrders === undefined ? null : (
        <Button label={t('orders.link')} variant="secondary" onPress={onMyOrders} />
      )}
      {onPayout === undefined ? null : (
        <Button label={t('payout.link')} variant="secondary" onPress={onPayout} />
      )}
      {onFavorites === undefined ? null : (
        <Button label={t('nav.favorites')} variant="secondary" onPress={onFavorites} />
      )}
      {onSavedSearches === undefined ? null : (
        <Button label={t('nav.saved_searches')} variant="secondary" onPress={onSavedSearches} />
      )}
      {onAlerts === undefined ? null : (
        <Button
          label={
            unread > 0
              ? `${t('nav.alerts')} (${t('alerts.unread_count', { count: unread })})`
              : t('nav.alerts')
          }
          variant="secondary"
          onPress={onAlerts}
        />
      )}
      {onRecentlyViewed === undefined ? null : (
        <Button label={t('nav.recently_viewed')} variant="secondary" onPress={onRecentlyViewed} />
      )}
      {onNotificationSettings === undefined ? null : (
        <Button
          label={t('settings.notifications.link')}
          variant="secondary"
          onPress={onNotificationSettings}
        />
      )}
      {onBlockedUsers === undefined ? null : (
        <Button label={t('block.list.link')} variant="secondary" onPress={onBlockedUsers} />
      )}

      <LanguageSelector
        label={t('account.language')}
        value={language}
        onChange={(next) => {
          setLanguage(next);
          saveLanguagePreference(next);
        }}
      />

      <View className="mt-4 gap-3">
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
