'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { areaForPath } from '@/lib/auth/auth-state';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './AppShell.module.css';
import { NavBar } from './NavBar';
import { RouteGuard } from './RouteGuard';

/** Skip link, the tab bar (hidden while signing in or setting up a profile) and the page. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const area = areaForPath(pathname);
  const showTabs = area === 'public' || area === 'protected';
  return (
    <>
      <a className={styles.skip} href="#main">
        {t('nav.skip_to_content')}
      </a>
      {showTabs ? <NavBar pathname={pathname} /> : null}
      <main id="main" tabIndex={-1} className={showTabs ? styles.main : styles.bare}>
        <RouteGuard>{children}</RouteGuard>
      </main>
    </>
  );
}
