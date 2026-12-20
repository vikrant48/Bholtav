import { safeNextPath } from '@/lib/auth/auth-state';
import { pageMetadata } from '@/lib/i18n/metadata';
import { EmailScreen } from '@/screens/EmailScreen';

export const generateMetadata = pageMetadata('auth.email.title', { noindex: true });

export default async function EmailPage({ searchParams }: PageProps<'/login/email'>) {
  const { next } = await searchParams;
  return <EmailScreen next={safeNextPath(next)} />;
}
