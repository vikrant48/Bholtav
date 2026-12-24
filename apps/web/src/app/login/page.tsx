import { env } from '@/env';
import { safeNextPath } from '@/lib/auth/auth-state';
import { pageMetadata } from '@/lib/i18n/metadata';
import { LoginOptionsScreen } from '@/screens/LoginOptionsScreen';

export const generateMetadata = pageMetadata('auth.login.title', { noindex: true });

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const { next } = await searchParams;
  const apple =
    env.NEXT_PUBLIC_APPLE_SERVICE_ID !== undefined &&
    env.NEXT_PUBLIC_APPLE_REDIRECT_URI !== undefined
      ? {
          serviceId: env.NEXT_PUBLIC_APPLE_SERVICE_ID,
          redirectUri: env.NEXT_PUBLIC_APPLE_REDIRECT_URI,
        }
      : null;
  return (
    <LoginOptionsScreen
      next={safeNextPath(next)}
      googleClientId={env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? null}
      apple={apple}
      phone={env.NEXT_PUBLIC_PHONE_SIGN_IN}
    />
  );
}
