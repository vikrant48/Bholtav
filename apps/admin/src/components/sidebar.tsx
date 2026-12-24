'use client';

import type { AdminMe } from '@bholtav/validation';
import Link from 'next/link';
import { countLabel, isActive, type NavCountKey, navItemsFor } from '@/lib/navigation';
import { useOpenCount } from '@/lib/open-counts';

function NavCount({ countKey }: { countKey: NavCountKey }) {
  const count = useOpenCount(countKey);
  if (count === null || (count.count === 0 && !count.more)) return null;
  const label = countLabel(count.count, count.more);
  return (
    <span className="nav-count" aria-label={`${label} open`}>
      {label}
    </span>
  );
}

/** The panel navigation: only the areas the staff member's role may use. */
export function Sidebar({
  me,
  pathname,
  onSignOut,
}: {
  me: AdminMe;
  pathname: string;
  onSignOut: () => void;
}) {
  const items = navItemsFor(me.role);
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">Bhavbol Admin</div>
      <nav aria-label="Admin sections">
        <ul className="nav">
          {items.map((item) => (
            <li key={item.href}>
              <Link href={item.href} aria-current={isActive(item, pathname) ? 'page' : undefined}>
                <span>{item.label}</span>
                {item.count === undefined ? null : <NavCount countKey={item.count} />}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sidebar-footer">
        <div>
          <div>{me.displayName ?? me.email ?? 'Staff member'}</div>
          <div className="muted">{me.role === 'admin' ? 'Admin' : 'Moderator'}</div>
        </div>
        <button type="button" className="btn btn-small" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </aside>
  );
}
