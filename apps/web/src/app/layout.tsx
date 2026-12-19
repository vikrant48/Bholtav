import type { Metadata } from 'next';
import type { ReactNode } from 'react';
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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
