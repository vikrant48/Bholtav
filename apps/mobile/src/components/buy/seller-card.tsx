import type { PublicListing } from '@bholtav/api-client';
import type { TrustSummary } from '@bholtav/validation';
import { Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { TrustSummaryView } from '@/components/trust/trust-summary';
import { monthYear } from '@/lib/buy/format';
import { useI18n } from '@/lib/i18n/i18n-context';

/** The seller as the card shows them (the generated type loses `null` on `responseTime`). */
export type SellerCardSeller = Omit<PublicListing['seller'], 'trust'> & { trust: TrustSummary };

/**
 * The seller's public details: photo, name, member since, Trust Score (or "New"), badges,
 * rating, completed sales, response time and a link to their public profile.
 */
export function SellerCard({
  seller,
  onOpenProfile,
}: {
  seller: SellerCardSeller;
  /** Opens the seller's public profile (no link without it). */
  onOpenProfile?: (userId: string) => void;
}) {
  const { t, language } = useI18n();
  const initial = seller.displayName.trim().charAt(0).toLocaleUpperCase();
  return (
    <View
      testID="seller-card"
      className="gap-3 rounded-lg border border-border bg-surface p-3 dark:border-border-dark dark:bg-surface-dark"
    >
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-border dark:bg-border-dark">
          {seller.avatarUrl === null ? (
            <Text className="text-lg font-bold text-text dark:text-text-dark">{initial}</Text>
          ) : (
            <Image
              source={{ uri: seller.avatarUrl }}
              accessibilityLabel={t('product.seller.avatar', { name: seller.displayName })}
              accessibilityIgnoresInvertColors
              style={{ width: '100%', height: '100%' }}
            />
          )}
        </View>
        <View className="flex-1 gap-0.5">
          <Text className="text-base font-semibold text-text dark:text-text-dark">
            {seller.displayName}
          </Text>
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('product.seller.member_since', { date: monthYear(seller.memberSince, language) })}
          </Text>
        </View>
      </View>
      <TrustSummaryView summary={seller.trust} />
      {onOpenProfile === undefined ? null : (
        <Button
          label={t('profile.public.view_profile')}
          variant="secondary"
          accessibilityLabel={`${t('profile.public.view_profile')}: ${seller.displayName}`}
          onPress={() => {
            onOpenProfile(seller.id);
          }}
        />
      )}
    </View>
  );
}
