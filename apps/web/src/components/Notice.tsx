import type { ReactNode } from 'react';
import styles from './Notice.module.css';

export interface NoticeProps {
  tone?: 'info' | 'success' | 'error';
  children: ReactNode;
}

/** A message for the user; errors are announced immediately (role="alert"). */
export function Notice({ tone = 'info', children }: NoticeProps) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={[styles.notice, tone === 'info' ? undefined : styles[tone]]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </p>
  );
}
