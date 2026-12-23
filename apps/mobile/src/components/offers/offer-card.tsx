import type { ChatOffer } from '@bholtav/api-client';
import type { OfferAction } from '@bholtav/validation';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import {
  offerActionLabel,
  offerCardAmount,
  offerCardStatus,
  timeLeftText,
  visibleOfferActions,
} from '@/lib/offers/format';
import { useNow } from '@/lib/offers/use-now';

function ActionButton({
  label,
  primary,
  disabled,
  onPress,
}: {
  label: string;
  primary: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 justify-center rounded-md px-3 active:opacity-80 ${
        primary
          ? 'bg-primary dark:bg-primary-dark'
          : 'border border-border-strong dark:border-border-strong-dark'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <Text
        className={`text-sm font-semibold ${
          primary ? 'text-on-primary dark:text-on-primary-dark' : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * A live offer card in the chat: the buyer's range or the seller's counter, the round, its status
 * (with "Backup offer" while the item is reserved for someone else), the time left while pending,
 * and the buttons the server allows the viewer (`allowedActions`). "Declined automatically" is
 * only ever sent to the seller.
 */
export function OfferCard({
  offer,
  role,
  busy,
  onAction,
}: {
  offer: ChatOffer;
  /** The viewer's side of the chat. */
  role: 'buyer' | 'seller';
  /** An action of this chat is being sent: buttons are disabled. */
  busy: boolean;
  onAction: (action: OfferAction, offer: ChatOffer) => void;
}) {
  const { t, language } = useI18n();
  const pending = offer.status === 'pending';
  const now = useNow(pending && offer.expiresAt !== null);
  const amount = offerCardAmount(offer, t, language);
  const actions = visibleOfferActions(offer, now);
  const open =
    offer.negotiationStatus === 'awaiting_seller' || offer.negotiationStatus === 'awaiting_buyer';

  return (
    <View
      testID={`offer-card-${offer.offerId}`}
      accessibilityLabel={t('offer.card.label', { round: offer.round })}
      className="min-w-56 gap-2 rounded-lg border border-border-strong bg-surface p-3 dark:border-border-strong-dark dark:bg-surface-dark"
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-xs font-semibold uppercase text-text-muted dark:text-text-muted-dark">
          {t('offer.card.round', { round: offer.round, max: offer.maxRounds })}
        </Text>
        {offer.isBackup && open ? (
          <Text
            testID="offer-backup-badge"
            className="rounded-full bg-background px-2 py-0.5 text-xs font-medium text-text dark:bg-background-dark dark:text-text-dark"
          >
            {t('offer.card.backup')}
          </Text>
        ) : null}
      </View>
      {amount === null ? null : (
        <Text className="text-lg font-bold text-text dark:text-text-dark">{amount}</Text>
      )}
      {offer.message === null ? null : (
        <Text selectable className="text-sm text-text dark:text-text-dark">
          {offer.message}
        </Text>
      )}
      <Text
        testID="offer-status"
        accessibilityLiveRegion="polite"
        className="text-sm font-medium text-text dark:text-text-dark"
      >
        {offerCardStatus(offer, t, language)}
      </Text>
      {offer.declinedAutomatically ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('offer.card.declined_automatically')}
        </Text>
      ) : null}
      {pending && offer.expiresAt !== null ? (
        <Text className="text-xs text-text-muted dark:text-text-muted-dark">
          {t('offer.card.expires_in', { time: timeLeftText(offer.expiresAt, now, t) })}
        </Text>
      ) : null}
      {actions.length === 0 ? null : (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {actions.map((action) => (
            <ActionButton
              key={action}
              label={t(offerActionLabel(action, role))}
              primary={action === 'accept'}
              disabled={busy}
              onPress={() => {
                onAction(action, offer);
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
