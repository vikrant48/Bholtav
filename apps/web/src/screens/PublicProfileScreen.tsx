import type { PublicProfile, ReviewsPage, SupportedLanguage } from '@bholtav/validation';
import styles from '@/components/browse/Browse.module.css';
import { UserSafetyActions } from '@/components/moderation/UserSafetyActions';
import { ReviewsList } from '@/components/trust/ReviewsList';
import trustStyles from '@/components/trust/Trust.module.css';
import { TrustSummaryView } from '@/components/trust/TrustSummaryView';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { memberSinceText, reviewCountText } from '@/lib/trust/trust';

export interface PublicProfileScreenProps {
  profile: PublicProfile;
  /** The first page of reviews (null when it could not be loaded). */
  reviews: ReviewsPage | null;
  t: I18nContextValue['t'];
  language: SupportedLanguage;
}

/**
 * A user's public profile (`/u/<id>`, server-rendered): photo, name, member since (month), the
 * profile's city text, Trust Score (or "New") with badges and stats, how many items they sell and
 * the reviews they received, plus "Report user" and "Block user" (Step 19). Never a phone number,
 * email address or location.
 */
export function PublicProfileScreen({ profile, reviews, t, language }: PublicProfileScreenProps) {
  const initial = Array.from(profile.displayName.trim())[0]?.toUpperCase() ?? '?';
  const listings = profile.activeListingsCount;
  return (
    <div className={styles.page}>
      <section className={styles.panel} aria-labelledby="profile-name">
        <div className={trustStyles.profileHeader}>
          <span className={trustStyles.profileAvatar} aria-hidden="true">
            {profile.avatarUrl === null ? (
              initial
            ) : (
              // Processed CDN avatar; next/image adds nothing here.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.avatarUrl} alt="" width={72} height={72} loading="lazy" />
            )}
          </span>
          <div>
            <h1 id="profile-name" className={trustStyles.profileName}>
              {profile.displayName}
            </h1>
            <p className={styles.small}>
              {t('profile.public.member_since', {
                date: memberSinceText(profile.memberSince, language),
              })}
            </p>
            {profile.city === null ? null : <p className={styles.small}>{profile.city}</p>}
          </div>
        </div>
        <TrustSummaryView trust={profile.trust} t={t} language={language} explain />
        <p className={styles.small}>
          {listings === 1
            ? t('profile.public.active_listings_one')
            : t('profile.public.active_listings', { count: listings })}
        </p>
        <UserSafetyActions userId={profile.id} name={profile.displayName} variant="buttons" />
      </section>

      <section className={styles.panel} aria-labelledby="profile-reviews">
        <h2 id="profile-reviews" className={styles.sectionTitle}>
          {t('reviews.title')}
          {profile.trust.ratingCount === 0 ? null : (
            <span className={styles.small}>
              {' · '}
              {reviewCountText(profile.trust.ratingCount, t)}
            </span>
          )}
        </h2>
        {reviews === null ? (
          <p className={styles.small}>{t('common.error.unexpected')}</p>
        ) : (
          <ReviewsList userId={profile.id} initial={reviews} />
        )}
      </section>
    </div>
  );
}
