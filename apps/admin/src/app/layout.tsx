import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { createThemeCss } from '@bholtav/ui-tokens';
import { Providers } from '@/components/providers';
import { env } from '@/env';
import { NONCE_HEADER } from '@/lib/csp';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
  title: { default: 'Bhavbol Admin', template: '%s | Bhavbol Admin' },
  // The admin panel must never appear in search results.
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
};

// Light/dark colour, radius and font CSS variables generated from @bholtav/ui-tokens.
const themeCss = createThemeCss();

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Set by src/proxy.ts for each request (Content-Security-Policy nonce).
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en">
      <head>
        {/* Trusted, build-time constant generated from design tokens. */}
        <style id="theme-tokens" nonce={nonce} dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
