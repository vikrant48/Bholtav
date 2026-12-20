'use client';

import { useEffect } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';

/**
 * After sign-in, the language saved in the profile wins over the browser language, unless the
 * user already chose a language in this browser (brief §8.5: saved choice → profile → device).
 */
export function ProfileLanguageSync() {
  const { profile } = useAuth();
  const { language, hasSavedChoice, setLanguage } = useI18n();
  const preferred = profile?.preferredLanguage;
  useEffect(() => {
    if (preferred !== undefined && !hasSavedChoice && preferred !== language) {
      setLanguage(preferred);
    }
  }, [preferred, hasSavedChoice, language, setLanguage]);
  return null;
}
