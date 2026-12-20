'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { canRender, redirectFor, safeNextPath, type AuthStatus } from '@/lib/auth/auth-state';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { Button } from './Button';
import { screenStyles } from './Screen';

/**
 * Sends each user to the pages their sign-in state allows (see auth-state.ts) and shows a loading
 * state until the page may be shown. Runs on every page, so the rules live in one place.
 */
export function RouteGuard({ children }: { children: ReactNode }) {
  const { status, retry } = useAuth();
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const previousStatus = useRef<AuthStatus>(status);

  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = status;
    const search = window.location.search;
    const target = redirectFor({
      status,
      pathname,
      currentPath: `${pathname}${search}`,
      next: safeNextPath(new URLSearchParams(search).get('next')),
      sessionEnded:
        status === 'signed-out' && (previous === 'signed-in' || previous === 'needs-profile'),
    });
    if (target !== null && target !== `${pathname}${search}`) router.replace(target);
  }, [status, pathname, router]);

  if (canRender(status, pathname)) return <>{children}</>;

  if (status === 'offline') {
    return (
      <div className={screenStyles.center} role="alert">
        <p>{t('common.error.offline_session')}</p>
        <Button inline onClick={retry}>
          {t('common.retry')}
        </Button>
      </div>
    );
  }
  return (
    <div className={screenStyles.center} role="status" aria-live="polite">
      <p>{t('common.loading')}</p>
    </div>
  );
}
