import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { createThemeCss } from '@bholtav/ui-tokens';
import { env } from '@/env';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
  title: {
    default: 'Bholtav – Buy and sell used products near you',
    template: '%s | Bholtav',
  },
  description: 'Buy and sell used products near you on Bholtav.',
};

// Light/dark colour, radius and font CSS variables generated from @bholtav/ui-tokens.
const themeCss = createThemeCss();

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Trusted, build-time constant generated from design tokens. */}
        <style id="theme-tokens" dangerouslySetInnerHTML={{ __html: themeCss }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
