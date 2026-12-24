import type { UserRole } from '@bholtav/shared-types';
import { type AdminArea, canAccessAdminArea } from '@bholtav/validation';

/** Live open counts shown next to some navigation items. */
export type NavCountKey = 'cases' | 'reports' | 'tickets';

export interface NavItem {
  area: AdminArea;
  href: string;
  label: string;
  count?: NavCountKey;
}

/** Every page of the panel, in sidebar order. */
export const NAV_ITEMS: readonly NavItem[] = [
  { area: 'dashboard', href: '/dashboard', label: 'Dashboard' },
  { area: 'moderation', href: '/moderation', label: 'Moderation queue', count: 'cases' },
  { area: 'reports', href: '/reports', label: 'Reports', count: 'reports' },
  { area: 'users', href: '/users', label: 'Users' },
  { area: 'disputes', href: '/disputes', label: 'Disputes', count: 'tickets' },
  { area: 'payouts', href: '/payouts', label: 'Payouts' },
  { area: 'categories', href: '/categories', label: 'Categories' },
  { area: 'settings', href: '/settings', label: 'Settings' },
  { area: 'banned_terms', href: '/banned-terms', label: 'Banned terms' },
  { area: 'staff', href: '/staff', label: 'Staff' },
  { area: 'audit_logs', href: '/audit-log', label: 'Audit log' },
];

/** The navigation items a role may use. */
export function navItemsFor(role: UserRole): NavItem[] {
  return NAV_ITEMS.filter((item) => canAccessAdminArea(role, item.area));
}

/** Whether `pathname` is the item's page or one of its sub-pages. */
export function isActive(item: NavItem, pathname: string): boolean {
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The count text for a badge: at most "99+" (lists are fetched one page of 100). */
export function countLabel(count: number, more: boolean): string {
  if (more || count > 99) return '99+';
  return String(count);
}
