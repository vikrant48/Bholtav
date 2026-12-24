'use client';

import type { SupportedLanguage } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { ProfileLanguageSync } from '@/components/ProfileLanguageSync';
import { env } from '@/env';
import { AuthProvider } from '@/lib/auth/AuthProvider';
import { ChatRealtimeProvider } from '@/lib/chat/ChatRealtimeProvider';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { saveLanguageChoice } from '@/lib/i18n/language';
import { createWebSessionManager } from '@/lib/session/manager';
import { ThemeProvider } from '@/lib/theme';
import type { ThemePreference } from '@/lib/theme-preference';

export interface ProvidersProps {
  initialLanguage: SupportedLanguage;
  initialLanguageSaved: boolean;
  initialTheme: ThemePreference;
  children: ReactNode;
}

/**
 * Client-side app state: language, theme, session, the realtime chat connection (signed-in users) and
 * the app shell around every page.
 */
export function Providers({
  initialLanguage,
  initialLanguageSaved,
  initialTheme,
  children,
}: ProvidersProps) {
  const router = useRouter();
  // One manager per page load. During server rendering it is never used (it only acts in
  // effects and event handlers), so it is created with the site URL instead of window.location.
  const [manager] = useState(() =>
    createWebSessionManager(
      typeof window === 'undefined' ? { baseUrl: env.NEXT_PUBLIC_SITE_URL } : {},
    ),
  );

  const onLanguageChange = useCallback(
    (language: SupportedLanguage) => {
      saveLanguageChoice(language);
      // Server-rendered text (page titles, the home page) follows the new cookie.
      router.refresh();
    },
    [router],
  );

  return (
    <I18nProvider
      initialLanguage={initialLanguage}
      initialSaved={initialLanguageSaved}
      onLanguageChange={onLanguageChange}
    >
      <ThemeProvider initialPreference={initialTheme}>
        <AuthProvider manager={manager}>
          <ProfileLanguageSync />
          <ChatRealtimeProvider>
            <AppShell>{children}</AppShell>
          </ChatRealtimeProvider>
        </AuthProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}
