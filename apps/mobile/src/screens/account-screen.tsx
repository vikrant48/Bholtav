import { Text } from 'react-native';
import { Heading } from '@/components/heading';
import { Screen } from '@/components/screen';
import { SettingsRow, SettingsSection } from '@/components/settings-list';
import { MyTrustCard } from '@/components/trust/my-trust-card';
import { useAuth } from '@/lib/auth/auth-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatIndianMobile } from '@/lib/phone-format';
import { useUnreadCount } from '@/lib/saved/queries';

/**
 * Profile tab: who is signed in, the own Trust Score with how to raise it, Settings, and the
 * user's activity (My listings, My orders, favourites, saved searches, alerts, recently viewed).
 * Account, language, theme, notification and privacy settings live on the Settings screen.
 */
export function AccountScreen({
  onSettings,
  onMyListings,
  onMyOrders,
  onFavorites,
  onSavedSearches,
  onAlerts,
  onRecentlyViewed,
}: {
  onSettings: () => void;
  onMyListings?: () => void;
  onMyOrders?: () => void;
  onFavorites?: () => void;
  onSavedSearches?: () => void;
  onAlerts?: () => void;
  onRecentlyViewed?: () => void;
}) {
  const unread = useUnreadCount();
  const { t } = useI18n();
  const { user } = useAuth();

  const phone = user?.phone ?? null;
  const identity = phone === null ? (user?.email ?? '') : formatIndianMobile(phone);

  return (
    <Screen>
      <Heading title={t('tabs.profile')} />
      <Text className="text-base text-text-muted dark:text-text-muted-dark">
        {t('account.signed_in_as', { identity })}
      </Text>
      <MyTrustCard />

      <SettingsSection>
        <SettingsRow label={t('settings.link')} onPress={onSettings} />
      </SettingsSection>

      <SettingsSection title={t('settings.section.activity')}>
        {onMyListings === undefined ? null : (
          <SettingsRow label={t('myListings.title')} onPress={onMyListings} />
        )}
        {onMyOrders === undefined ? null : (
          <SettingsRow label={t('orders.link')} onPress={onMyOrders} />
        )}
        {onFavorites === undefined ? null : (
          <SettingsRow label={t('nav.favorites')} onPress={onFavorites} />
        )}
        {onSavedSearches === undefined ? null : (
          <SettingsRow label={t('nav.saved_searches')} onPress={onSavedSearches} />
        )}
        {onAlerts === undefined ? null : (
          <SettingsRow
            label={t('nav.alerts')}
            value={unread > 0 ? t('alerts.unread_count', { count: unread }) : undefined}
            onPress={onAlerts}
          />
        )}
        {onRecentlyViewed === undefined ? null : (
          <SettingsRow label={t('nav.recently_viewed')} onPress={onRecentlyViewed} />
        )}
      </SettingsSection>
    </Screen>
  );
}
