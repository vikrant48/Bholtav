import type { ReactNode } from 'react';
import styles from './Screen.module.css';

export interface ScreenProps {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}

/** Page column with a heading (one h1 per page). */
export function Screen({ title, subtitle, children }: ScreenProps) {
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{title}</h1>
      {subtitle === undefined ? null : <p className={styles.subtitle}>{subtitle}</p>}
      {children}
    </section>
  );
}

export { styles as screenStyles };
