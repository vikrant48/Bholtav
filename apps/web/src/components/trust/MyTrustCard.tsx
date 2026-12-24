'use client';

import {
  ACCOUNT_AGE_MAX_POINTS,
  DEALS_MAX_POINTS,
  EMAIL_VERIFIED_POINTS,
  ID_VERIFIED_POINTS,
  PHONE_VERIFIED_POINTS,
  RATING_MAX_POINTS,
  RESPONSE_MAX_POINTS,
  type MyTrust,
  type SupportedLanguage,
  type TrustComponents,
} from '@bholtav/validation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n, type I18nContextValue } from '@/lib/i18n/I18nProvider';
import { fetchMyTrust } from '@/lib/trust/trust-api';
import {
  componentLabelKey,
  pointsText,
  publicProfilePath,
  reviewDateText,
  TRUST_COMPONENT_ORDER,
} from '@/lib/trust/trust';
import styles from './Trust.module.css';
import { TrustSummaryView } from './TrustSummaryView';

/** The maximum points per part (the reports penalty has none: it only takes points away). */
const COMPONENT_MAX: Readonly<Record<Exclude<keyof TrustComponents, 'reportsPenalty'>, number>> = {
  phoneVerified: PHONE_VERIFIED_POINTS,
  emailVerified: EMAIL_VERIFIED_POINTS,
  idVerified: ID_VERIFIED_POINTS,
  ratings: RATING_MAX_POINTS,
  deals: DEALS_MAX_POINTS,
  responseTime: RESPONSE_MAX_POINTS,
  accountAge: ACCOUNT_AGE_MAX_POINTS,
};

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; trust: MyTrust };

export interface MyTrustCardProps {
  /** The signed-in user's ID (link to their public profile). */
  userId: string;
}

/**
 * The account screen's "Your Trust Score" (GET /v1/me/trust, owner only): the summary as others see
 * it, the score even while "New", the points per part and what would raise the score.
 */
export function MyTrustCard({ userId }: MyTrustCardProps) {
  const { t, language } = useI18n();
  const { client } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void fetchMyTrust(client).then((result) => {
      if (!active) return;
      setState(result.ok ? { status: 'ready', trust: result.data } : { status: 'error' });
    });
    return () => {
      active = false;
    };
  }, [client]);

  // Nothing to show if it cannot be loaded: the rest of the account screen still works.
  if (state.status === 'error') return null;

  return (
    <section className={styles.form} aria-labelledby="my-trust">
      <h2 id="my-trust" className={styles.reviewer}>
        {t('trust.mine.title')}
      </h2>
      {state.status === 'loading' ? (
        <p className={styles.muted} role="status">
          {t('common.loading')}
        </p>
      ) : (
        <MyTrustDetails trust={state.trust} t={t} language={language} />
      )}
      <Link href={publicProfilePath(userId)} className={styles.profileLink}>
        {t('profile.public.view_profile')}
      </Link>
    </section>
  );
}

function componentPoints(
  component: keyof TrustComponents,
  components: TrustComponents,
  t: I18nContextValue['t'],
  language: SupportedLanguage,
): string {
  const points = pointsText(components[component], language);
  if (component === 'reportsPenalty') return points;
  return t('trust.component.points', { points, max: COMPONENT_MAX[component] });
}

function MyTrustDetails({
  trust,
  t,
  language,
}: {
  trust: MyTrust;
  t: I18nContextValue['t'];
  language: SupportedLanguage;
}) {
  const { summary, score, components, hints, computedAt } = trust;
  return (
    <>
      {score === null ? (
        <p className={styles.muted}>{t('trust.mine.pending')}</p>
      ) : summary.isNew ? (
        <p className={styles.muted}>{t('trust.mine.new_hint', { score })}</p>
      ) : null}
      <TrustSummaryView trust={summary} t={t} language={language} explain />
      {components === null ? null : (
        <dl className={styles.points}>
          {TRUST_COMPONENT_ORDER.map((component) => (
            <div key={component} style={{ display: 'contents' }}>
              <dt>{t(componentLabelKey(component))}</dt>
              <dd>{componentPoints(component, components, t, language)}</dd>
            </div>
          ))}
        </dl>
      )}
      <h3 className={styles.reviewer}>{t('trust.mine.improve')}</h3>
      {hints.length === 0 ? (
        <p className={styles.muted}>{t('trust.mine.all_done')}</p>
      ) : (
        <ul className={styles.hints}>
          {hints.map((hint) => (
            <li key={hint}>{t(`trust.hint.${hint}`)}</li>
          ))}
        </ul>
      )}
      {computedAt === null ? null : (
        <p className={styles.muted}>
          {t('trust.mine.updated', { time: reviewDateText(computedAt, language) })}
        </p>
      )}
    </>
  );
}
