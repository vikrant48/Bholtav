'use client';

import { screenStyles } from '@/components/Screen';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Home tab. Rendered on the server too (public, indexed): name and tagline for everyone. */
export function HomeScreen() {
  const { t } = useI18n();
  const { profile } = useAuth();
  return (
    <section className={screenStyles.screen}>
      <h1 className={screenStyles.title}>{t('app.name')}</h1>
      <p className={screenStyles.subtitle}>{t('app.tagline')}</p>
      {profile === null ? null : <h2>{t('home.greeting', { name: profile.displayName })}</h2>}
      <p>{t('home.placeholder')}</p>
    </section>
  );
}
