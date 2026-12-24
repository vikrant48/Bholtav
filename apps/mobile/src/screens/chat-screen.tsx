import {
  type ChatImage,
  type ChatMessage,
  type ChatOffer,
  type Client,
  type Conversation,
  type Media,
  MediaUploadError,
} from '@bholtav/api-client';
import { findContactDetails, type OfferAction } from '@bholtav/validation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { CenteredMessage } from '@/components/centered-message';
import { Composer } from '@/components/chat/composer';
import { ReportSheet } from '@/components/moderation/report-sheet';
import { ConnectionBanner } from '@/components/chat/connection-banner';
import { MessageBubble, PendingBubble } from '@/components/chat/message-bubble';
import { PhotoViewer } from '@/components/chat/photo-viewer';
import { Notice } from '@/components/notice';
import { PriceSheet } from '@/components/offers/price-sheet';
import { RangeSheet } from '@/components/offers/range-sheet';
import { ReservedBanner } from '@/components/offers/reserved-banner';
import { type OpenOrder, usePurchaseFlow } from '@/components/orders/purchase-flow';
import { ApiRequestError, useApiErrorReader } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-context';
import { allMessages } from '@/lib/chat/cache';
import { type ChatRow, chatRows, dayLabel, isReadByOther, userName } from '@/lib/chat/format';
import { useConversation, useMarkChatRead, useMessagePages } from '@/lib/chat/queries';
import { applyIncomingMessage, useChatRealtime } from '@/lib/chat/realtime-context';
import { type PendingMessage, useSendQueue } from '@/lib/chat/use-send-queue';
import { useOtherTyping, useTypingSender } from '@/lib/chat/use-typing';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useBlockedByMe } from '@/lib/moderation/queries';
import { type BlockResult, useBlockToggle } from '@/lib/moderation/use-block-toggle';
import { currentNegotiationId } from '@/lib/offers/cache';
import {
  type OfferActionRequest,
  useCancelReservation,
  useMarketplaceSettings,
  useNegotiation,
  useOfferAction,
} from '@/lib/offers/queries';
import { usePurchaseOptions } from '@/lib/orders/queries';
import type { PickedPhoto } from '@/lib/photo-picker';
import { formatPrice } from '@/lib/sell/format';
import { useServices } from '@/lib/services';

/** The list counts as scrolled to the newest message within this distance (points). */
const AT_NEWEST_DISTANCE = 80;

type Row = ChatRow | { kind: 'pending'; key: string; item: PendingMessage };

/** The offer form open over the chat. */
type OfferSheet =
  | { kind: 'accept'; offer: ChatOffer }
  | { kind: 'seller_counter'; offer: ChatOffer }
  | { kind: 'buyer_counter'; offer: ChatOffer };

export interface ChatScreenProps {
  conversationId: string;
  /** The screen is visible and the app in the foreground (read receipts, unread counts). */
  focused: boolean;
  onBack: () => void;
  onOpenListing: (listing: { id: string; title: string }) => void;
  /** Opens an order (order notices, "Complete purchase"). */
  onOpenOrder: OpenOrder;
  /** A new unique key (UUID) per message, offer or order action: its `Idempotency-Key`. */
  newKey: () => string;
  pickPhoto: () => Promise<PickedPhoto | null>;
  uploadPhoto: (
    client: Client,
    photo: PickedPhoto,
    onProgress: (fraction: number) => void,
  ) => Promise<Media>;
}

function ChatHeader({
  conversation,
  onBack,
  onOpenListing,
  onMore,
}: {
  conversation: Conversation;
  onBack: () => void;
  onOpenListing: (listing: { id: string; title: string }) => void;
  /** Opens the menu: report or block the other member. */
  onMore: () => void;
}) {
  const { t, language } = useI18n();
  const { listing } = conversation;
  const unavailable = listing.status === 'unavailable';
  const details = [
    listing.pricePaise === null ? null : formatPrice(listing.pricePaise, language),
    unavailable || listing.status === 'sold' ? t('chat.listing.unavailable') : null,
  ].filter((part) => part !== null);
  return (
    <View className="flex-row items-center gap-2 border-b border-border px-2 py-2 dark:border-border-dark">
      <View>
        <Button label={t('common.back')} variant="ghost" onPress={onBack} />
      </View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${t('chat.open_listing')}: ${listing.title}`}
        accessibilityState={{ disabled: unavailable }}
        disabled={unavailable}
        onPress={() => {
          onOpenListing({ id: listing.id, title: listing.title });
        }}
        className="flex-1 flex-row items-center gap-3 active:opacity-80"
      >
        {listing.coverThumbUrl === null ? (
          <View className="h-10 w-10 rounded-md bg-surface dark:bg-surface-dark" />
        ) : (
          <Image
            source={{ uri: listing.coverThumbUrl }}
            accessibilityIgnoresInvertColors
            className="h-10 w-10 rounded-md bg-surface dark:bg-surface-dark"
          />
        )}
        <View className="flex-1">
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            className="text-base font-semibold text-text dark:text-text-dark"
          >
            {userName(conversation.otherUser, t)}
          </Text>
          <Text numberOfLines={1} className="text-sm text-text-muted dark:text-text-muted-dark">
            {[listing.title, ...details].join(' · ')}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('chat.menu.more')}
        onPress={onMore}
        testID="chat-menu"
        className="h-11 w-11 items-center justify-center rounded-full active:opacity-70"
      >
        <Text className="text-2xl font-bold text-text dark:text-text-dark">⋯</Text>
      </Pressable>
    </View>
  );
}

/**
 * One chat (`/chats/<id>`): messages newest at the bottom (older ones load on scrolling up), day
 * separators, read receipts (✓ sent, ✓✓ read), "… is typing", and the composer.
 *
 * Offers (Step 15) show as live cards with the buttons the server allows the viewer (accept,
 * counter, decline, withdraw), updated from `offer:updated`; an accepted deal shows the reservation
 * banner with "Complete purchase" (reserved buyer) and "Cancel reservation". Order notices link to
 * the order (Step 17).
 *
 * Messages are sent optimistically with their own `Idempotency-Key` and can be retried. Text with
 * a phone number, UPI ID or email address is refused before a deal is accepted: the check runs
 * here first (explained under the composer) and again on the server. Opening the chat, and new
 * messages from the other member while it is on screen, mark it read.
 *
 * The header menu reports or blocks the other member (Step 19). When either member blocked the
 * other, the chat says "You can't contact this user" and the composer is disabled; it never says
 * who blocked whom.
 */
export function ChatScreen({
  conversationId,
  focused,
  onBack,
  onOpenListing,
  onOpenOrder,
  newKey,
  pickPhoto,
  uploadPhoto,
}: ChatScreenProps) {
  const { t, language, translateCode } = useI18n();
  const readError = useApiErrorReader();
  const { manager } = useServices();
  const { user } = useAuth();
  const viewerId = user?.id ?? null;
  const queryClient = useQueryClient();
  const { realtime, setActiveConversation } = useChatRealtime();
  const conversation = useConversation(conversationId);
  const pages = useMessagePages(conversationId);
  const markRead = useMarkChatRead(conversationId);
  const [text, setText] = useState('');
  const [serverBlocked, setServerBlocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [photo, setPhoto] = useState<ChatImage | null>(null);
  const [atNewest, setAtNewest] = useState(true);
  const markedUpTo = useRef<string | null>(null);
  const [sheet, setSheet] = useState<OfferSheet | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [blockResult, setBlockResult] = useState<BlockResult | null>(null);
  const blockedByMe = useBlockedByMe(conversation.data?.otherUser.id ?? null);
  const block = useBlockToggle(setBlockResult);

  const typingSender = useTypingSender(realtime, conversationId);
  const otherTyping = useOtherTyping(
    realtime,
    conversationId,
    conversation.data?.otherUser.id ?? null,
  );

  const queue = useSendQueue({
    client: manager.client,
    conversationId,
    newKey,
    uploadPhoto,
    onSent: (message: ChatMessage) => {
      applyIncomingMessage(queryClient, message, viewerId, true);
    },
    onContactBlocked: (refused) => {
      setText((current) => (current === '' ? refused : current));
      setServerBlocked(true);
    },
    describeError: (error) =>
      error instanceof MediaUploadError ? translateCode(error.code) : readError(error).message,
  });

  // On screen: live messages here do not count as unread.
  useEffect(() => {
    if (!focused) return;
    setActiveConversation(conversationId, true);
    return () => {
      setActiveConversation(conversationId, false);
    };
  }, [focused, conversationId, setActiveConversation]);

  const messages = allMessages(pages.data);
  const settings = useMarketplaceSettings();
  const negotiation = useNegotiation(currentNegotiationId(messages));
  const offerAction = useOfferAction(conversationId, newKey);
  const cancelReservation = useCancelReservation(conversationId, newKey);
  const reservedBuyer =
    negotiation.data?.role === 'buyer' && negotiation.data.reservation?.status === 'active';
  const purchaseOptions = usePurchaseOptions(conversation.data?.listing.id ?? null, reservedBuyer);
  const purchase = usePurchaseFlow({ newKey, onOpenOrder });
  const newest = messages[0];
  const newestFromOther = messages.find(
    (message) => message.senderId !== null && message.senderId !== viewerId,
  );

  // Mark read when the newest message from the other member is on screen.
  const { mutate: markReadUpTo } = markRead;
  useEffect(() => {
    if (!focused || !atNewest || newest === undefined || newestFromOther === undefined) return;
    if (markedUpTo.current === newestFromOther.id) return;
    markedUpTo.current = newestFromOther.id;
    markReadUpTo(newest.id);
  }, [focused, atNewest, newest, newestFromOther, markReadUpTo]);

  if (conversation.isPending) return <CenteredMessage message={t('common.loading')} loading />;
  if (conversation.isError) {
    const notFound =
      conversation.error instanceof ApiRequestError && conversation.error.status === 404;
    return (
      <CenteredMessage
        message={
          notFound
            ? translateCode('chat.conversation_not_found')
            : readError(conversation.error).message
        }
        actionLabel={notFound ? t('common.back') : t('common.retry')}
        onAction={
          notFound
            ? onBack
            : () => {
                void conversation.refetch();
              }
        }
      />
    );
  }

  const chat = conversation.data;
  const clientBlocked = !chat.dealAccepted && findContactDetails(text).length > 0;
  const composerError = chat.blocked
    ? t('chat.blocked.composer')
    : clientBlocked || serverBlocked
      ? t('chat.contact_blocked')
      : null;

  const openMenu = () => {
    setBlockResult(null);
    const other = chat.otherUser;
    const blocking = blockedByMe.data !== true;
    Alert.alert(userName(other, t), undefined, [
      {
        text: t('report.action.user'),
        onPress: () => {
          setReporting(true);
        },
      },
      {
        text: blocking ? t('block.action.block') : t('block.action.unblock'),
        style: blocking ? 'destructive' : 'default',
        onPress: () => {
          block.confirm({ id: other.id, name: other.displayName }, blocking);
        },
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const rows: Row[] = [
    ...[...queue.pending]
      .reverse()
      .map((item): Row => ({ kind: 'pending', key: `pending-${item.key}`, item })),
    ...chatRows(messages),
  ];

  const send = () => {
    const trimmed = text.trim();
    if (trimmed === '' || composerError !== null || chat.blocked) return;
    typingSender.stop();
    queue.sendText(trimmed);
    setText('');
  };

  const attachPhoto = async () => {
    setNotice(null);
    try {
      const picked = await pickPhoto();
      if (picked !== null) queue.sendPhoto(picked);
    } catch {
      setNotice(t('common.error.unexpected'));
    }
  };

  const runOfferAction = (request: OfferActionRequest) => {
    setNotice(null);
    setSheetError(null);
    const inSheet = sheet !== null;
    offerAction.mutate(request, {
      onSuccess: () => {
        setSheet(null);
      },
      onError: (error) => {
        const message = readError(error).message;
        if (inSheet) setSheetError(message);
        else setNotice(message);
      },
    });
  };

  const confirmOffer = (title: string, body: string, label: string, run: () => void) => {
    Alert.alert(title, body, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: label, onPress: run },
    ]);
  };

  const askingPaise = chat.listing.pricePaise;

  /** A button on an offer card (only the actions the server allows are shown). */
  const onOfferAction = (action: OfferAction, offer: ChatOffer) => {
    if (offerAction.isPending) return;
    const negotiationId = offer.negotiationId;
    const openSheet = (next: OfferSheet) => {
      if (askingPaise === null || settings.data === undefined) {
        setNotice(
          askingPaise === null
            ? translateCode('offer.listing_unavailable')
            : t('common.error.unexpected'),
        );
        return;
      }
      setSheetError(null);
      setSheet(next);
    };
    switch (action) {
      case 'accept':
        if (chat.role === 'seller') {
          openSheet({ kind: 'accept', offer });
          return;
        }
        confirmOffer(
          t('offer.accept.title'),
          offer.pricePaise === null || settings.data === undefined
            ? ''
            : t('offer.accept.confirm_buyer', {
                price: formatPrice(offer.pricePaise, language),
                hours: settings.data.reservationHours,
              }),
          t('offer.action.accept'),
          () => {
            runOfferAction({ action: 'accept', negotiationId, pricePaise: null });
          },
        );
        return;
      case 'counter':
        openSheet({ kind: chat.role === 'seller' ? 'seller_counter' : 'buyer_counter', offer });
        return;
      case 'decline':
        confirmOffer(
          t('offer.confirm.decline_title'),
          t('offer.confirm.decline_body'),
          t('offer.action.decline'),
          () => {
            runOfferAction({ action: 'decline', negotiationId });
          },
        );
        return;
      case 'withdraw':
        confirmOffer(
          t('offer.confirm.withdraw_title'),
          t('offer.confirm.withdraw_body'),
          t('offer.action.withdraw'),
          () => {
            runOfferAction({ action: 'withdraw', negotiationId });
          },
        );
        return;
    }
  };

  const onCancelReservation = (reservationId: string) => {
    const current = negotiation.data;
    if (current === undefined) return;
    confirmOffer(
      t('offer.confirm.cancel_reservation_title'),
      t('offer.confirm.cancel_reservation_body'),
      t('offer.action.cancel_reservation'),
      () => {
        setNotice(null);
        cancelReservation.mutate(
          { reservationId, negotiationId: current.id },
          {
            onError: (error) => {
              setNotice(readError(error).message);
            },
          },
        );
      },
    );
  };

  const completePurchase = () => {
    const options = purchaseOptions.data;
    if (options === undefined) {
      setNotice(
        purchaseOptions.isError ? readError(purchaseOptions.error).message : t('common.loading'),
      );
      if (purchaseOptions.isError) void purchaseOptions.refetch();
      return;
    }
    setNotice(null);
    const reason = purchase.start(chat.listing.id, options);
    if (reason !== null) setNotice(reason);
  };

  const closeSheet = () => {
    setSheet(null);
    setSheetError(null);
  };

  const renderSheet = () => {
    if (sheet === null || askingPaise === null || settings.data === undefined) return null;
    const { offer } = sheet;
    const negotiationId = offer.negotiationId;
    if (sheet.kind === 'buyer_counter') {
      return (
        <RangeSheet
          title={t('offer.counter.title_buyer')}
          submitLabel={t('offer.counter.send')}
          askingPaise={askingPaise}
          settings={settings.data}
          dealAccepted={chat.dealAccepted}
          backup={offer.isBackup}
          showRoundsNote={false}
          submitting={offerAction.isPending}
          error={sheetError}
          onSubmit={(body) => {
            runOfferAction({ action: 'counter', negotiationId, body });
          }}
          onClose={closeSheet}
        />
      );
    }
    if (offer.minPaise === null || offer.maxPaise === null) return null;
    return (
      <PriceSheet
        mode={sheet.kind === 'accept' ? 'accept' : 'counter'}
        buyerMinPaise={offer.minPaise}
        buyerMaxPaise={offer.maxPaise}
        askingPaise={askingPaise}
        reservationHours={settings.data.reservationHours}
        submitting={offerAction.isPending}
        error={sheetError}
        onSubmit={(pricePaise) => {
          runOfferAction(
            sheet.kind === 'accept'
              ? { action: 'accept', negotiationId, pricePaise }
              : { action: 'counter', negotiationId, body: { pricePaise } },
          );
        }}
        onClose={closeSheet}
      />
    );
  };

  const loadOlder = () => {
    if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
  };

  const renderRow = ({ item: row }: { item: Row }) => {
    switch (row.kind) {
      case 'pending':
        return (
          <PendingBubble
            item={row.item}
            onRetry={() => {
              queue.retry(row.item.key);
            }}
            onDiscard={() => {
              queue.discard(row.item.key);
            }}
          />
        );
      case 'day':
        return (
          <Text className="py-2 text-center text-xs font-medium text-text-muted dark:text-text-muted-dark">
            {dayLabel(row.iso, language, t)}
          </Text>
        );
      case 'message': {
        const own = row.message.senderId !== null && row.message.senderId === viewerId;
        return (
          <MessageBubble
            message={row.message}
            own={own}
            read={own && isReadByOther(row.message, chat.otherLastReadAt)}
            role={chat.role}
            offerBusy={offerAction.isPending}
            onOpenPhoto={setPhoto}
            onOfferAction={onOfferAction}
            onOpenOrder={onOpenOrder}
          />
        );
      }
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      className="flex-1 bg-background dark:bg-background-dark"
    >
      <ChatHeader
        conversation={chat}
        onBack={onBack}
        onOpenListing={onOpenListing}
        onMore={openMenu}
      />
      {chat.blocked ? (
        <View testID="chat-blocked" className="px-4 pt-2">
          <Notice tone="info" message={t('chat.blocked')} />
        </View>
      ) : null}
      {blockResult === null ? null : (
        <View className="px-4 pt-2">
          <Notice tone={blockResult.tone} message={blockResult.message} />
        </View>
      )}
      <ReservedBanner
        negotiation={negotiation.data}
        cancelling={cancelReservation.isPending}
        onCancel={onCancelReservation}
        onCompletePurchase={completePurchase}
      />
      <ConnectionBanner />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <FlatList<Row>
          testID="chat-messages"
          inverted
          data={rows}
          keyExtractor={(row) => row.key}
          renderItem={renderRow}
          contentContainerClassName="py-2"
          onEndReachedThreshold={0.3}
          onEndReached={loadOlder}
          onScroll={(event) => {
            setAtNewest(event.nativeEvent.contentOffset.y <= AT_NEWEST_DISTANCE);
          }}
          scrollEventThrottle={100}
          ListEmptyComponent={
            pages.isPending ? (
              <Text className="py-8 text-center text-sm text-text-muted dark:text-text-muted-dark">
                {t('common.loading')}
              </Text>
            ) : pages.isError ? (
              <View className="gap-3 p-4">
                <Notice message={readError(pages.error).message} />
                <Button
                  label={t('common.retry')}
                  variant="secondary"
                  onPress={() => {
                    void pages.refetch();
                  }}
                />
              </View>
            ) : undefined
          }
          // Inverted list: the footer is drawn at the top, above the oldest message.
          ListFooterComponent={
            pages.hasNextPage ? (
              <View className="px-4 py-2">
                <Button
                  label={t('chat.load_older')}
                  variant="ghost"
                  loading={pages.isFetchingNextPage}
                  onPress={loadOlder}
                />
              </View>
            ) : pages.isSuccess ? (
              <View className="px-4 py-3">
                <Notice tone="info" message={t('chat.safety_tip')} />
              </View>
            ) : undefined
          }
        />
        {otherTyping ? (
          <Text
            accessibilityLiveRegion="polite"
            testID="chat-typing"
            className="px-4 pb-1 text-sm italic text-text-muted dark:text-text-muted-dark"
          >
            {t('chat.typing', { name: userName(chat.otherUser, t) })}
          </Text>
        ) : null}
        {notice === null ? null : (
          <View className="px-4 pb-2">
            <Notice message={notice} />
          </View>
        )}
        <Composer
          value={text}
          onChangeText={(next) => {
            setText(next);
            setServerBlocked(false);
            typingSender.onInput(next);
          }}
          onSend={send}
          onAttachPhoto={() => {
            void attachPhoto();
          }}
          onBlur={typingSender.stop}
          error={composerError}
          disabled={pages.isPending || chat.blocked}
        />
      </KeyboardAvoidingView>
      <PhotoViewer
        image={photo}
        onClose={() => {
          setPhoto(null);
        }}
      />
      {renderSheet()}
      {purchase.sheet}
      {reporting ? (
        <ReportSheet
          target={{ targetType: 'user', userId: chat.otherUser.id }}
          onClose={() => {
            setReporting(false);
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}
