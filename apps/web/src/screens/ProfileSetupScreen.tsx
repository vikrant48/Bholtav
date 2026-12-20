'use client';

import { Screen } from '@/components/Screen';
import { ProfileForm } from '@/components/profile/ProfileForm';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** First sign-in: the profile must be set up before the rest of the app opens. */
export function ProfileSetupScreen({ geolocation }: { geolocation?: Geolocation }) {
  const { t } = useI18n();
  const { refreshUser } = useAuth();
  return (
    <Screen title={t('profile.setup.title')} subtitle={t('profile.setup.subtitle')}>
      <ProfileForm
        initial={null}
        submitLabel="profile.setup.finish"
        // The account is now complete; the route guard then opens `next` or the home tab.
        onSaved={() => refreshUser()}
        {...(geolocation === undefined ? {} : { geolocation })}
      />
    </Screen>
  );
}
