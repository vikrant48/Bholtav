import type { SupportedLanguage } from '@bholtav/validation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { AuthProvider } from '@/lib/auth/auth-context';
import {
  BuyerLocationProvider,
  type LocationChoice,
  loadLocationChoice,
} from '@/lib/buy/buyer-location';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import { loadSavedLanguage, resolveInitialLanguage, saveLanguage } from '@/lib/i18n/language';
import { getCurrentLocation } from '@/lib/location';
import { loadOnboardingDone, OnboardingProvider } from '@/lib/onboarding';
import { useServices } from '@/lib/services';

interface Preferences {
  language: SupportedLanguage;
  languageSaved: boolean;
  onboardingDone: boolean;
  buyerLocation: LocationChoice | null;
}

async function loadPreferences(
  load: () => Promise<[string | null, boolean, LocationChoice | null]>,
  deviceTags: readonly string[],
): Promise<Preferences> {
  const [savedLanguage, onboardingDone, buyerLocation] = await load().catch(
    (): [string | null, boolean, LocationChoice | null] => [null, false, null],
  );
  const { language, saved } = resolveInitialLanguage(savedLanguage, deviceTags);
  return { language, languageSaved: saved, onboardingDone, buyerLocation };
}

/**
 * Loads device preferences (language, onboarding flag, buyer location), then provides i18n,
 * onboarding, auth and buyer location state. Renders nothing until the preferences are read (the
 * splash screen is still showing). Needs ServicesProvider and QueryClientProvider above it.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  const services = useServices();
  const { storage } = services;
  const [preferences, setPreferences] = useState<Preferences | null>(null);

  useEffect(() => {
    let active = true;
    void loadPreferences(
      () =>
        Promise.all([
          loadSavedLanguage(storage),
          loadOnboardingDone(storage),
          loadLocationChoice(storage),
        ]),
      services.deviceLanguageTags(),
    ).then((loaded) => {
      if (active) setPreferences(loaded);
    });
    return () => {
      active = false;
    };
  }, [services, storage]);

  const onSaveChoice = useCallback(
    (language: SupportedLanguage) => saveLanguage(storage, language),
    [storage],
  );

  if (preferences === null) return null;

  return (
    <I18nProvider
      initialLanguage={preferences.language}
      hasSavedChoice={preferences.languageSaved}
      onSaveChoice={onSaveChoice}
    >
      <OnboardingProvider initialDone={preferences.onboardingDone} storage={storage}>
        <AuthProvider>
          <BuyerLocationProvider
            initialChoice={preferences.buyerLocation}
            storage={storage}
            locate={getCurrentLocation}
          >
            {children}
          </BuyerLocationProvider>
        </AuthProvider>
      </OnboardingProvider>
    </I18nProvider>
  );
}
