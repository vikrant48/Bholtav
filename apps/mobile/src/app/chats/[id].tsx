import * as Crypto from 'expo-crypto';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { pickChatPhoto, uploadChatPhoto } from '@/lib/chat/chat-photo';
import { goBack, openListing, openOrder } from '@/lib/navigation';
import { ChatScreen } from '@/screens/chat-screen';

/** Whether the app is in the foreground. */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
    });
    return () => {
      subscription.remove();
    };
  }, []);
  return active;
}

/** One chat (`/chats/<conversation id>`). */
export default function ChatRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [focused, setFocused] = useState(false);
  const appActive = useAppActive();
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => {
        setFocused(false);
      };
    }, []),
  );
  return (
    <ChatScreen
      key={id}
      conversationId={id}
      focused={focused && appActive}
      onBack={goBack}
      onOpenListing={openListing}
      onOpenOrder={openOrder}
      newKey={Crypto.randomUUID}
      pickPhoto={pickChatPhoto}
      uploadPhoto={uploadChatPhoto}
    />
  );
}
