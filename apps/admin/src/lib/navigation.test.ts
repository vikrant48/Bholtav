import { describe, expect, it } from 'vitest';
import { countLabel, isActive, NAV_ITEMS, navItemsFor } from './navigation';

describe('admin navigation', () => {
  it('shows moderators only the day-to-day areas', () => {
    expect(navItemsFor('moderator').map((item) => item.href)).toEqual([
      '/dashboard',
      '/moderation',
      '/reports',
      '/users',
      '/disputes',
    ]);
  });

  it('shows admins every area', () => {
    expect(navItemsFor('admin')).toEqual(NAV_ITEMS);
    expect(navItemsFor('admin').map((item) => item.href)).toContain('/audit-log');
  });

  it('shows normal users nothing', () => {
    expect(navItemsFor('user')).toEqual([]);
  });

  it('marks sub-pages active and caps counts', () => {
    const users = NAV_ITEMS.find((item) => item.href === '/users');
    expect(users).toBeDefined();
    if (users === undefined) return;
    expect(isActive(users, '/users/0193')).toBe(true);
    expect(isActive(users, '/usersx')).toBe(false);
    expect(countLabel(7, false)).toBe('7');
    expect(countLabel(100, true)).toBe('99+');
  });
});
