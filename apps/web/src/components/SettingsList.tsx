import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './SettingsList.module.css';

/** A titled group of rows on one card (Settings, Profile). */
export function SettingsSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      {title === undefined ? null : <h2 className={styles.sectionTitle}>{title}</h2>}
      <div className={styles.card}>{children}</div>
    </section>
  );
}

/** One link row: a label, an optional value or badge on the right and an arrow. */
export function SettingsLink({
  href,
  label,
  value,
}: {
  href: string;
  label: string;
  value?: string | undefined;
}) {
  return (
    <Link href={href} className={styles.row}>
      <span className={styles.label}>{label}</span>
      {value === undefined ? null : <span className={styles.value}>{value}</span>}
      <span className={styles.chevron} aria-hidden="true">
        ›
      </span>
    </Link>
  );
}

/** A card area with setting controls (language, theme). */
export function SettingsPanel({ children }: { children: ReactNode }) {
  return <div className={styles.panel}>{children}</div>;
}
