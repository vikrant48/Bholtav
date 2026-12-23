'use client';

import Link from 'next/link';
import favoriteStyles from '@/components/favorites/Favorites.module.css';
import { badgeText } from '@/lib/alerts/alerts';
import { useUnreadCount } from '@/lib/alerts/use-unread-count';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useChatUnreadCount } from '@/lib/chat/use-chat-unread-count';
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

/** The Chats tab shows the unread message count of signed-in users. */
const CHATS_HREF = '/chats';

/** Shown to signed-in users only, with the unread count. */
export const ALERTS_TAB = { href: '/alerts', label: 'nav.alerts' } as const;

export function isTabActive(href: string, pathname: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The main tabs: a bottom bar on phones, a top bar on wide screens. */
export function NavBar({ pathname }: { pathname: string }) {
  const { t } = useI18n();
  const { status } = useAuth();
  const unread = useUnreadCount();
  const chatUnread = useChatUnreadCount();
  const signedIn = status === 'signed-in';
  const alertsLabel =
    unread > 0 ? t('alerts.unread_label', { count: unread }) : t(ALERTS_TAB.label);
  return (
    <nav className={styles.nav} aria-label={t('nav.label')}>
      <ul className={styles.list}>
        {TABS.slice(0, 4).map((tab) => {
          const badge = tab.href === CHATS_HREF && chatUnread > 0 ? chatUnread : 0;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                className={styles.link}
                aria-label={badge > 0 ? t('chat.unread_label', { count: badge }) : undefined}
                aria-current={isTabActive(tab.href, pathname) ? 'page' : undefined}
              >
                {t(tab.label)}
                {badge > 0 ? (
                  <span className={favoriteStyles.navBadge} aria-hidden="true">
                    {badgeText(badge)}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
        {signedIn ? (
          <li>
            <Link
              href={ALERTS_TAB.href}
              className={styles.link}
              aria-label={alertsLabel}
              aria-current={isTabActive(ALERTS_TAB.href, pathname) ? 'page' : undefined}
            >
              {t(ALERTS_TAB.label)}
              {unread > 0 ? (
                <span className={favoriteStyles.navBadge} aria-hidden="true">
                  {badgeText(unread)}
                </span>
              ) : null}
            </Link>
          </li>
        ) : null}
        {TABS.slice(4).map((tab) => (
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
