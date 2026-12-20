import { safeNextPath } from '@/lib/auth/auth-state';
import { pageMetadata } from '@/lib/i18n/metadata';
import { OtpScreen } from '@/screens/OtpScreen';

export const generateMetadata = pageMetadata('auth.otp.title', { noindex: true });

/** The phone number comes from sessionStorage (never the URL); see otp-flow.ts. */
export default async function OtpPage({ searchParams }: PageProps<'/login/otp'>) {
  const { next } = await searchParams;
  return <OtpScreen next={safeNextPath(next)} />;
}
