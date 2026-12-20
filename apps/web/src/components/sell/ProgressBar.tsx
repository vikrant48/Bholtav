import styles from './Sell.module.css';

export interface ProgressBarProps {
  /** Progress from 0 to 1. */
  value: number;
  label: string;
  /** Read out instead of the percentage, e.g. "Step 2 of 7: Details". */
  valueText?: string;
  tone?: 'default' | 'danger';
}

/** A horizontal progress bar (role="progressbar", 0–100). */
export function ProgressBar({ value, label, valueText, tone = 'default' }: ProgressBarProps) {
  const percent = Math.round(Math.min(Math.max(value, 0), 1) * 100);
  return (
    <div
      className={styles.track}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={valueText}
    >
      <span
        className={[styles.fill, tone === 'danger' ? styles.fillDanger : undefined]
          .filter(Boolean)
          .join(' ')}
        style={{ width: `${String(percent)}%` }}
      />
    </div>
  );
}
