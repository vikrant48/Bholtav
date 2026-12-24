import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { createThemeCss } from '@bholtav/ui-tokens';
import { cookies } from 'next/headers';
import { env } from '@/env';
import { getRequestLanguage, getServerTranslator } from '@/lib/i18n/server';
import { parseThemePreference, THEME_COOKIE, themeAttribute } from '@/lib/theme-preference';
import { Providers } from './providers';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerTranslator();
  const name = t('app.name');
  return {
    metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
    title: {
      default: `${name} – ${t('app.tagline')}`,
      template: `%s | ${name}`,
    },
    description: t('app.tagline'),
  };
}

// Light/dark colour, radius and font CSS variables generated from @bholtav/ui-tokens.
const themeCss = createThemeCss();

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The saved language (cookie) or the browser's Accept-Language decides the first render.
  const { language, saved } = await getRequestLanguage();
  // The theme chosen in Settings (cookie); without one the page follows the device.
  const theme = parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang={language} data-theme={themeAttribute(theme)}>
      <head>
        {/* Trusted, build-time constant generated from design tokens. */}
        <style id="theme-tokens" dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      <body>
        <Providers initialLanguage={language} initialLanguageSaved={saved} initialTheme={theme}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
