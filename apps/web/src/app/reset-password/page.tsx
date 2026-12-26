import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/i18n/metadata';
import { ResetPasswordScreen } from '@/screens/ResetPasswordScreen';

const baseMetadata = pageMetadata('auth.reset.title', { noindex: true });

/**
 * The emailed link (`/reset-password#token=…`). The token is in the fragment, which browsers never
 * send to a server; the screen reads it and removes it from the address bar. `no-referrer` keeps
 * this page's address out of every request it makes as well.
 */
export async function generateMetadata(): Promise<Metadata> {
  return { ...(await baseMetadata()), referrer: 'no-referrer' };
}

/** Open to everyone (RouteGuard), client-rendered and never indexed. */
export default function ResetPasswordPage() {
  return <ResetPasswordScreen />;
}
