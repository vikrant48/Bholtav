import { useState } from 'react';
import { Heading } from '@/components/heading';
import { ProfileForm } from '@/components/profile-form';
import { Screen } from '@/components/screen';
import { useAuth } from '@/lib/auth/auth-context';
import { useI18n } from '@/lib/i18n/i18n-context';
import { emptyProfileValues } from '@/lib/profile-form';

/** First sign-in: set up the profile, then the app opens (the navigator switches by itself). */
export function ProfileSetupScreen() {
  const { t, language } = useI18n();
  const { markProfileComplete } = useAuth();
  const [initialValues] = useState(() => emptyProfileValues(language));

  return (
    <Screen>
      <Heading title={t('profile.setup.title')} subtitle={t('profile.setup.subtitle')} />
      <ProfileForm
        initialValues={initialValues}
        submitLabel={t('profile.setup.finish')}
        onSaved={markProfileComplete}
      />
    </Screen>
  );
}
