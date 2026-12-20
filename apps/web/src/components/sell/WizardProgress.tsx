'use client';

import { SELL_STEPS, sellStepIndex, type SellStep } from '@bholtav/validation';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { ProgressBar } from './ProgressBar';
import styles from './Sell.module.css';

export interface WizardProgressProps {
  step: SellStep;
  /** Steps the seller may open (already reached). */
  canOpen: (step: SellStep) => boolean;
  onOpen: (step: SellStep) => void;
}

/** "Step n of 7 · Name", a progress bar and the list of steps (reached ones can be opened). */
export function WizardProgress({ step, canOpen, onOpen }: WizardProgressProps) {
  const { t } = useI18n();
  const current = sellStepIndex(step) + 1;
  const total = SELL_STEPS.length;
  const progressText = t('sell.progress', { current, total });
  return (
    <div className={styles.progress}>
      <p className={styles.progressText}>
        {progressText} · {t(`sell.step.${step}`)}
      </p>
      <ProgressBar
        value={current / total}
        label={t('sell.progress_label')}
        valueText={`${progressText}: ${t(`sell.step.${step}`)}`}
      />
      <nav aria-label={t('sell.progress_label')}>
        <ol className={styles.steps}>
          {SELL_STEPS.map((item) => (
            <li key={item}>
              <button
                type="button"
                className={styles.stepLink}
                aria-current={item === step ? 'step' : undefined}
                disabled={item !== step && !canOpen(item)}
                onClick={() => {
                  if (item !== step) onOpen(item);
                }}
              >
                {`${String(sellStepIndex(item) + 1)}. ${t(`sell.step.${item}`)}`}
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
