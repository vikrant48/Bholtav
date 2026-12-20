import { useEffect } from 'react';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useMyProfile } from '@/lib/profile';

/**
 * Once the profile has loaded, uses its preferred language unless the user already picked one on
 * this device (saved choice → profile → device language → English).
 */
export function useProfileLanguage(): void {
  const { applyProfileLanguage } = useI18n();
  const preferred = useMyProfile().data?.preferredLanguage;
  useEffect(() => {
    if (preferred !== undefined) applyProfileLanguage(preferred);
  }, [preferred, applyProfileLanguage]);
}
