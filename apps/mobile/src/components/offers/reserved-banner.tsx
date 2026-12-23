import type { NegotiationView } from '@bholtav/validation';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText, timeLeftText } from '@/lib/offers/format';
import { useNow } from '@/lib/offers/use-now';

/**
 * Under the chat header: the reservation of this chat's accepted deal (until when, time left,
 * "Complete purchase" for the reserved buyer and "Cancel reservation" for both sides), or, for a
 * backup buyer, that the item is reserved for someone else but offers are still possible.
 */
export function ReservedBanner({
  negotiation,
  cancelling,
  onCancel,
  onCompletePurchase,
}: {
  /** The chat's current negotiation (viewer's view), if any. */
  negotiation: NegotiationView | undefined;
  cancelling: boolean;
  onCancel: (reservationId: string) => void;
  /** The reserved buyer completes the purchase (method sheet, or their open order). */
  onCompletePurchase: () => void;
}) {
  const { t, language } = useI18n();
  const reservation =
    negotiation?.status === 'accepted' && negotiation.reservation?.status === 'active'
      ? negotiation.reservation
      : null;
  const now = useNow(reservation !== null);

  if (negotiation === undefined) return null;
  if (reservation === null || Date.parse(reservation.expiresAt) <= now) {
    const open =
      negotiation.status === 'awaiting_seller' || negotiation.status === 'awaiting_buyer';
    if (!open || !negotiation.isBackup || negotiation.role !== 'buyer') return null;
    return (
      <View testID="reserved-banner" className="bg-info px-4 py-2 dark:bg-info-dark">
        <Text className="text-sm text-on-info dark:text-on-info-dark">
          {t('offer.reserved.for_other')}
        </Text>
      </View>
    );
  }

  const time = deadlineText(reservation.expiresAt, language);
  return (
    <View testID="reserved-banner" className="gap-1 bg-info px-4 py-2 dark:bg-info-dark">
      <Text className="text-sm font-semibold text-on-info dark:text-on-info-dark">
        {negotiation.role === 'buyer'
          ? t('offer.reserved.for_you', { time })
          : t('offer.reserved.seller', { time })}
      </Text>
      <Text className="text-sm text-on-info dark:text-on-info-dark">
        {t('offer.reserved.time_left', { time: timeLeftText(reservation.expiresAt, now, t) })}
      </Text>
      {negotiation.role === 'buyer' ? (
        <>
          <Text className="text-sm text-on-info dark:text-on-info-dark">
            {t('offer.reserved.buy_now_soon')}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onCompletePurchase}
            className="min-h-11 justify-center self-start active:opacity-70"
          >
            <Text className="text-sm font-semibold text-on-info underline dark:text-on-info-dark">
              {t('buy.complete_purchase')}
            </Text>
          </Pressable>
        </>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: cancelling, busy: cancelling }}
        disabled={cancelling}
        onPress={() => {
          onCancel(reservation.id);
        }}
        className={`min-h-11 justify-center self-start active:opacity-70 ${cancelling ? 'opacity-50' : ''}`}
      >
        <Text className="text-sm font-semibold text-on-info underline dark:text-on-info-dark">
          {t('offer.action.cancel_reservation')}
        </Text>
      </Pressable>
    </View>
  );
}
