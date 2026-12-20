import { safeNextPath } from '@/lib/auth/auth-state';
import { pageMetadata } from '@/lib/i18n/metadata';
import { PhoneScreen } from '@/screens/PhoneScreen';

export const generateMetadata = pageMetadata('auth.phone.title', { noindex: true });

export default async function PhonePage({ searchParams }: PageProps<'/login/phone'>) {
  const { next } = await searchParams;
  return <PhoneScreen next={safeNextPath(next)} />;
}
