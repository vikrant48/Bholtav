import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { ReportSheet } from '@/components/moderation/report-sheet';
import { Notice } from '@/components/notice';
import { ReviewItem } from '@/components/reviews/review-item';
import { Screen } from '@/components/screen';
import { TrustBadges, TrustScore } from '@/components/trust/trust-summary';
import { ApiRequestError, useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { monthYear } from '@/lib/buy/format';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useBlockedByMe } from '@/lib/moderation/queries';
import { type BlockResult, useBlockToggle } from '@/lib/moderation/use-block-toggle';
import {
  badgeChips,
  completedSalesText,
  ratingText,
  responseTimeText,
  reviewCountText,
} from '@/lib/trust/format';
import { usePublicProfile, useUserReviews } from '@/lib/trust/queries';
import { LabelWithInfo } from '@/components/info-tip';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">{label}</Text>
      <Text className="flex-1 text-right text-sm font-medium text-text dark:text-text-dark">
        {value}
      </Text>
    </View>
  );
}

/** The reviews the user received (visible ones only), newest first, page by page. */
function ReviewsList({ userId, total }: { userId: string; total: number }) {
  const { t } = useI18n();
  const readError = useApiErrorReader();
  const reviews = useUserReviews(userId);
  const items = reviews.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <View testID="profile-reviews" className="gap-2">
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {`${t('reviews.title')} · ${reviewCountText(total, t)}`}
      </Text>
      {reviews.isPending ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('common.loading')}
        </Text>
      ) : null}
      {reviews.isError ? (
        <View className="gap-2">
          <Text className="text-sm text-danger dark:text-danger-dark">
            {readError(reviews.error).message}
          </Text>
          <Button
            label={t('common.retry')}
            variant="secondary"
            onPress={() => {
              void reviews.refetch();
            }}
          />
        </View>
      ) : null}
      {reviews.isSuccess && items.length === 0 ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('reviews.empty')}
        </Text>
      ) : null}
      {items.map((review) => (
        <ReviewItem key={review.id} review={review} />
      ))}
      {reviews.hasNextPage ? (
        <Button
          label={t('reviews.load_more')}
          variant="secondary"
          loading={reviews.isFetchingNextPage}
          disabled={reviews.isFetchingNextPage}
          onPress={() => {
            void reviews.fetchNextPage();
          }}
        />
      ) : null}
      {reviews.isSuccess && items.length > 0 && !reviews.hasNextPage ? (
        <Text className="text-xs text-text-muted dark:text-text-muted-dark">
          {t('reviews.end')}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A user's public profile (`/user/<id>`): photo, name, member since (month), city, Trust Score
 * (or "New"), badges with explanations, stats (ratings, items sold, response time), how many items
 * they have for sale and the reviews they received. Never a phone number, email or location.
 * Other users' profiles also offer "Report user" and "Block user" / "Unblock" (Step 19).
 */
export function PublicProfileScreen({ userId, onBack }: { userId: string; onBack: () => void }) {
  const { t, language, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const profile = usePublicProfile(userId);
  const viewerId = useAuth().user?.id ?? null;
  const own = viewerId === userId;
  const blockedByMe = useBlockedByMe(own ? null : userId);
  const [result, setResult] = useState<BlockResult | null>(null);
  const [reporting, setReporting] = useState(false);
  const block = useBlockToggle(setResult);

  if (profile.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (profile.isError) {
    const notFound = profile.error instanceof ApiRequestError && profile.error.status === 404;
    return (
      <CenteredMessage
        message={notFound ? translateCode('user.not_found') : readError(profile.error).message}
        actionLabel={notFound ? t('common.back') : t('common.retry')}
        onAction={
          notFound
            ? onBack
            : () => {
                void profile.refetch();
              }
        }
      />
    );
  }

  const data = profile.data;
  const { trust } = data;
  const initial = data.displayName.trim().charAt(0).toLocaleUpperCase();
  const responseTime = responseTimeText(trust, t);

  return (
    <Screen testID="public-profile-screen">
      <View className="flex-row">
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
      <View className="flex-row items-center gap-4">
        <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-border dark:bg-border-dark">
          {data.avatarUrl === null ? (
            <Text className="text-2xl font-bold text-text dark:text-text-dark">{initial}</Text>
          ) : (
            <Image
              source={{ uri: data.avatarUrl }}
              accessibilityLabel={t('product.seller.avatar', { name: data.displayName })}
              accessibilityIgnoresInvertColors
              style={{ width: '100%', height: '100%' }}
            />
          )}
        </View>
        <View className="flex-1 gap-1">
          <Text
            accessibilityRole="header"
            className="text-2xl font-bold text-text dark:text-text-dark"
          >
            {data.displayName}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('profile.public.member_since', { date: monthYear(data.memberSince, language) })}
          </Text>
          {data.city === null ? null : (
            <Text className="text-sm text-text-muted dark:text-text-muted-dark">{data.city}</Text>
          )}
        </View>
      </View>

      <View className="gap-3 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark">
        <TrustScore summary={trust} />
        <TrustBadges badges={badgeChips(trust)} />
        <View testID="profile-stats" className="gap-1">
          <Stat label={t('profile.public.ratings')} value={ratingText(trust, t, language)} />
          <Stat
            label={t('profile.public.completed_sales')}
            value={completedSalesText(trust.completedSales, t)}
          />
          {responseTime === null ? null : (
            <Stat label={t('profile.public.response_time')} value={responseTime} />
          )}
        </View>
        <LabelWithInfo
          label={t('trust.score.label')}
          info={t('trust.explanation')}
          className="text-xs text-text-muted dark:text-text-muted-dark"
        />
      </View>

      <Text className="text-base text-text dark:text-text-dark">
        {data.activeListingsCount === 1
          ? t('profile.public.active_listings_one')
          : t('profile.public.active_listings', { count: data.activeListingsCount })}
      </Text>

      {own ? null : (
        <View testID="profile-safety-actions" className="gap-2">
          {result === null ? null : <Notice tone={result.tone} message={result.message} />}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button
                label={t('report.action.user')}
                variant="secondary"
                onPress={() => {
                  setResult(null);
                  setReporting(true);
                }}
              />
            </View>
            <View className="flex-1">
              <Button
                label={
                  blockedByMe.data === true ? t('block.action.unblock') : t('block.action.block')
                }
                variant="secondary"
                loading={block.pending}
                disabled={block.pending || blockedByMe.isPending}
                onPress={() => {
                  setResult(null);
                  block.confirm({ id: userId, name: data.displayName }, blockedByMe.data !== true);
                }}
              />
            </View>
          </View>
        </View>
      )}

      <ReviewsList userId={userId} total={trust.ratingCount} />
      {reporting ? (
        <ReportSheet
          target={{ targetType: 'user', userId }}
          onClose={() => {
            setReporting(false);
          }}
        />
      ) : null}
    </Screen>
  );
}
