import type { SupportedLanguage, TrustSummary } from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import {
  badgeHelpKey,
  badgeLabelKey,
  chipBadges,
  completedSalesText,
  ratingSummaryText,
} from '@/lib/trust/trust';
import styles from './Trust.module.css';

export interface TrustSummaryViewProps {
  trust: TrustSummary;
  /** The request's translator (server) or `useI18n().t` (browser). */
  t: I18nContextValue['t'];
  language: SupportedLanguage;
  /** Adds "What is the Trust Score?" with what goes into it. */
  explain?: boolean;
}

/**
 * A user's trust as everyone sees it (seller card, public profile): the Trust Score, or "New"
 * until their first completed deal, their badges (each opens a short explanation on tap, click or
 * keyboard, and shows it on hover), rating average and count, items sold and how fast they reply.
 * No hooks, so it renders on the server and in the browser.
 */
export function TrustSummaryView({ trust, t, language, explain = false }: TrustSummaryViewProps) {
  const badges = chipBadges(trust);
  const showNew = trust.isNew || trust.score === null;
  return (
    <div className={styles.trust}>
      <div className={styles.scoreRow}>
        <span className={styles.scoreLabel}>{t('trust.score.label')}</span>
        {showNew ? (
          <details className={styles.badge}>
            <summary className={styles.newBadge} title={t('trust.new.explanation')}>
              {t('trust.new')}
            </summary>
            <p className={styles.help}>{t('trust.new.explanation')}</p>
          </details>
        ) : (
          <span
            className={styles.score}
            role="img"
            aria-label={t('trust.score.a11y', { score: trust.score ?? 0 })}
          >
            {t('trust.score.value', { score: trust.score ?? 0 })}
          </span>
        )}
      </div>

      {badges.length === 0 ? null : (
        <ul className={styles.badges} aria-label={t('trust.badges_label')}>
          {badges.map((badge) => (
            <li key={badge}>
              <details className={styles.badge}>
                <summary className={styles.chip} title={t(badgeHelpKey(badge))}>
                  {t(badgeLabelKey(badge))}
                </summary>
                <p className={styles.help}>{t(badgeHelpKey(badge))}</p>
              </details>
            </li>
          ))}
        </ul>
      )}

      <ul className={styles.stats}>
        <li>{ratingSummaryText(trust, t, language)}</li>
        <li>{completedSalesText(trust.completedSales, t)}</li>
        {trust.responseTime === null ? null : (
          <li>{t(`trust.response_time.${trust.responseTime}`)}</li>
        )}
      </ul>

      {explain ? (
        <details className={styles.about}>
          <summary>{t('trust.about_title')}</summary>
          <p className={styles.help}>{t('trust.explanation')}</p>
        </details>
      ) : null}
    </div>
  );
}
