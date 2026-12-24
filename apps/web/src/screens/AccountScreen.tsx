'use client';

import { Screen, screenStyles } from '@/components/Screen';
import { SettingsLink, SettingsSection } from '@/components/SettingsList';
import { MyTrustCard } from '@/components/trust/MyTrustCard';
import { useAuth } from '@/lib/auth/AuthProvider';
import { formatIndianMobile } from '@/lib/auth/otp-flow';
import { useI18n } from '@/lib/i18n/I18nProvider';

/**
 * Profile tab: who is signed in, their own Trust Score with how to raise it, Settings, and the
 * user's activity (My listings, orders, favourites, saved searches, alerts, recently viewed).
 * Account, language, theme, notification and privacy settings live on the Settings page.
 */
export function AccountScreen() {
  const { t } = useI18n();
  const { session } = useAuth();

  const user = session?.user;
  const identity =
    user?.phone !== null && user?.phone !== undefined
      ? formatIndianMobile(user.phone)
      : (user?.email ?? '');

  return (
    <Screen title={t('account.title')}>
      <p className={screenStyles.subtitle}>{t('account.signed_in_as', { identity })}</p>
      {user === undefined ? null : <MyTrustCard userId={user.id} />}
      <SettingsSection>
        <SettingsLink href="/settings" label={t('settings.link')} />
      </SettingsSection>
      <SettingsSection title={t('settings.section.activity')}>
        <SettingsLink href="/my-listings" label={t('myListings.title')} />
        <SettingsLink href="/orders" label={t('orders.link')} />
        <SettingsLink href="/favorites" label={t('nav.favorites')} />
        <SettingsLink href="/saved-searches" label={t('nav.saved_searches')} />
        <SettingsLink href="/alerts" label={t('nav.alerts')} />
        <SettingsLink href="/recently-viewed" label={t('nav.recently_viewed')} />
      </SettingsSection>
    </Screen>
  );
}
