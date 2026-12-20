'use client';

import Link from 'next/link';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './AppShell.module.css';

export const TABS: readonly { href: string; label: AppMessageKey }[] = [
  { href: '/', label: 'tabs.home' },
  { href: '/search', label: 'tabs.search' },
  { href: '/sell', label: 'tabs.sell' },
  { href: '/chats', label: 'tabs.chats' },
  { href: '/profile', label: 'tabs.profile' },
];

export function isTabActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The five main tabs: a bottom bar on phones, a top bar on wide screens. */
export function NavBar({ pathname }: { pathname: string }) {
  const { t } = useI18n();
  return (
    <nav className={styles.nav} aria-label={t('nav.label')}>
      <ul className={styles.list}>
        {TABS.map((tab) => (
          <li key={tab.href}>
            <Link
              href={tab.href}
              className={styles.link}
              aria-current={isTabActive(tab.href, pathname) ? 'page' : undefined}
            >
              {t(tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
