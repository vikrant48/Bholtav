import { redirect } from 'next/navigation';
import { env } from '@/env';
import { safeNextPath, withNext } from '@/lib/auth/auth-state';
import { pageMetadata } from '@/lib/i18n/metadata';
import { PhoneScreen } from '@/screens/PhoneScreen';

export const generateMetadata = pageMetadata('auth.phone.title', { noindex: true });

export default async function PhonePage({ searchParams }: PageProps<'/login/phone'>) {
  const { next } = await searchParams;
  const safeNext = safeNextPath(next);
  // Phone sign-in is off until SMS is set up (brief 8.27): old links go to the other options.
  if (!env.NEXT_PUBLIC_PHONE_SIGN_IN) {
    redirect(withNext('/login', safeNext));
  }
  return <PhoneScreen next={safeNext} />;
}
