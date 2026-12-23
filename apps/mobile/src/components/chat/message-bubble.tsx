import type { ChatImage, ChatMessage, ChatOffer } from '@bholtav/api-client';
import type { OfferAction } from '@bholtav/validation';
import type { ReactNode } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { OfferCard } from '@/components/offers/offer-card';
import { clockTime, systemOrderId, systemText } from '@/lib/chat/format';
import type { PendingMessage } from '@/lib/chat/use-send-queue';
import { useI18n } from '@/lib/i18n/i18n-context';

/** Widest photo in a bubble (points). */
const PHOTO_MAX = 220;

function photoSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PHOTO_MAX / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function Bubble({ own, children }: { own: boolean; children: ReactNode }) {
  return (
    <View className={`max-w-[80%] gap-1 ${own ? 'self-end items-end' : 'self-start items-start'}`}>
      {children}
    </View>
  );
}

function Footer({ time, receipt }: { time: string; receipt: 'sent' | 'read' | null }) {
  const { t } = useI18n();
  return (
    <View className="flex-row items-center gap-1 px-1">
      <Text className="text-xs text-text-muted dark:text-text-muted-dark">{time}</Text>
      {receipt === null ? null : (
        <Text
          accessibilityLabel={t(receipt === 'read' ? 'chat.receipt.read' : 'chat.receipt.sent')}
          testID={`receipt-${receipt}`}
          className={`text-xs font-bold ${receipt === 'read' ? 'text-primary dark:text-primary-dark' : 'text-text-muted dark:text-text-muted-dark'}`}
        >
          {receipt === 'read' ? '✓✓' : '✓'}
        </Text>
      )}
    </View>
  );
}

function PhotoContent({ image, onOpen }: { image: ChatImage; onOpen: (image: ChatImage) => void }) {
  const { t } = useI18n();
  const size = photoSize(image.width, image.height);
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={t('chat.photo.open')}
      onPress={() => {
        onOpen(image);
      }}
      className="overflow-hidden rounded-lg active:opacity-80"
    >
      <Image
        source={{ uri: image.url }}
        accessibilityLabel={t('chat.photo.alt')}
        accessibilityIgnoresInvertColors
        style={size}
        className="bg-surface dark:bg-surface-dark"
      />
    </Pressable>
  );
}

/** A saved message: text, photo, live offer card or (centred) system notice. */
export function MessageBubble({
  message,
  own,
  read,
  role,
  offerBusy,
  onOpenPhoto,
  onOfferAction,
  onOpenOrder,
}: {
  message: ChatMessage;
  /** Sent by the viewer. */
  own: boolean;
  /** Own messages: the other member has read it. */
  read: boolean;
  /** The viewer's side of the chat (offer card buttons). */
  role: 'buyer' | 'seller';
  /** An offer action is being sent: card buttons are disabled. */
  offerBusy: boolean;
  onOpenPhoto: (image: ChatImage) => void;
  onOfferAction: (action: OfferAction, offer: ChatOffer) => void;
  /** Opens an order (order notices link to it). */
  onOpenOrder: (orderId: string) => void;
}) {
  const { t, language, translateCode, known } = useI18n();
  const time = clockTime(message.createdAt, language);

  if (message.type === 'system' && message.system !== null) {
    const orderId = systemOrderId(message.system);
    return (
      <View testID={`message-${message.id}`} className="items-center px-6 py-1">
        <Text className="rounded-full bg-surface px-3 py-1 text-center text-sm text-text-muted dark:bg-surface-dark dark:text-text-muted-dark">
          {systemText(message.system, t, translateCode, known)}
        </Text>
        {orderId === null ? null : (
          <Pressable
            accessibilityRole="link"
            onPress={() => {
              onOpenOrder(orderId);
            }}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text className="text-sm font-semibold text-primary underline dark:text-primary-dark">
              {t('chat.system.order.view')}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }

  const receipt = own ? (read ? 'read' : 'sent') : null;
  let content: ReactNode = null;
  if (message.type === 'image' && message.image !== null) {
    content = <PhotoContent image={message.image} onOpen={onOpenPhoto} />;
  } else if (message.type === 'offer' && message.offer !== null) {
    content = (
      <OfferCard offer={message.offer} role={role} busy={offerBusy} onAction={onOfferAction} />
    );
  } else if (message.text !== null) {
    content = (
      <View
        className={`rounded-2xl px-3 py-2 ${own ? 'bg-primary dark:bg-primary-dark' : 'bg-surface dark:bg-surface-dark'}`}
      >
        <Text
          selectable
          className={`text-base ${own ? 'text-on-primary dark:text-on-primary-dark' : 'text-text dark:text-text-dark'}`}
        >
          {message.text}
        </Text>
      </View>
    );
  }

  return (
    <View testID={`message-${message.id}`} className="px-4 py-1">
      <Bubble own={own}>
        {content}
        <Footer time={time} receipt={receipt} />
      </Bubble>
    </View>
  );
}

/** A message on its way (or not sent): text or local photo, with progress, retry and remove. */
export function PendingBubble({
  item,
  onRetry,
  onDiscard,
}: {
  item: PendingMessage;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const { t } = useI18n();
  const failed = item.status === 'failed';
  const photo = item.photo;
  return (
    <View testID={`pending-${item.key}`} className="px-4 py-1">
      <Bubble own>
        {photo === null ? (
          <View className="rounded-2xl bg-primary px-3 py-2 opacity-70 dark:bg-primary-dark">
            <Text className="text-base text-on-primary dark:text-on-primary-dark">{item.text}</Text>
          </View>
        ) : (
          <Image
            source={{ uri: photo.uri }}
            accessibilityLabel={t('chat.photo.alt')}
            accessibilityIgnoresInvertColors
            style={{ width: PHOTO_MAX * 0.75, height: PHOTO_MAX * 0.75 }}
            className="rounded-lg opacity-70"
          />
        )}
        {failed ? (
          <View className="items-end gap-1">
            <Text accessibilityRole="alert" className="text-xs text-danger dark:text-danger-dark">
              {item.error === null
                ? t('chat.message.failed')
                : `${t('chat.message.failed')} ${item.error}`}
            </Text>
            <View className="flex-row gap-4">
              <Pressable
                accessibilityRole="button"
                onPress={onDiscard}
                className="min-h-11 justify-center"
              >
                <Text className="text-sm font-medium text-text-muted dark:text-text-muted-dark">
                  {t('chat.message.discard')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={onRetry}
                className="min-h-11 justify-center"
              >
                <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
                  {t('chat.message.retry')}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Text
            accessibilityLiveRegion="polite"
            className="px-1 text-xs text-text-muted dark:text-text-muted-dark"
          >
            {item.progress === null
              ? t('chat.message.sending')
              : t('chat.photo.uploading', { percent: Math.round(item.progress * 100) })}
          </Text>
        )}
      </Bubble>
    </View>
  );
}
