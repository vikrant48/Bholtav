'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect } from 'react';
import { Sidebar } from '@/components/sidebar';
import { ErrorBanner, Loading } from '@/components/ui';
import { useAdminMe, useAdminSessionStatus, useRestoreAdminSession, useSignOut } from '@/lib/auth';
import { useIdleSignOut } from '@/lib/idle';

/**
 * Every panel page: restores the session (refresh cookie), sends signed-out visitors to /login,
 * shows the role-filtered sidebar and signs out after 30 minutes without activity. Pages check
 * their own area with `useCan` (the API checks the role again on every call).
 */
export default function PanelLayout({ children }: { children: ReactNode }) {
  useRestoreAdminSession();
  const status = useAdminSessionStatus();
  const { me, isLoading } = useAdminMe();
  const router = useRouter();
  const pathname = usePathname();
  const signOut = useSignOut();

  useEffect(() => {
    if (status === 'signed-out') {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  const onIdle = useCallback(() => {
    void signOut();
  }, [signOut]);
  useIdleSignOut(status === 'signed-in', onIdle);

  if (status !== 'signed-in' || isLoading) {
    return (
      <main className="auth-page">
        <Loading />
      </main>
    );
  }
  if (me === null) {
    return (
      <main className="auth-page">
        <div className="card auth-card">
          <ErrorBanner error={new Error('me')} />
          <button type="button" className="btn" onClick={onIdle}>
            Sign in again
          </button>
        </div>
      </main>
    );
  }
  return (
    <div className="shell">
      <Sidebar me={me} pathname={pathname} onSignOut={onIdle} />
      <main className="main">{children}</main>
    </div>
  );
}
