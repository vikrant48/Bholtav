import type { ChatImage } from '@bholtav/api-client';
import { Image, Modal, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { useI18n } from '@/lib/i18n/i18n-context';

/** A chat photo over the whole screen (its signed link), with Close. */
export function PhotoViewer({ image, onClose }: { image: ChatImage | null; onClose: () => void }) {
  const { t } = useI18n();
  const { width, height } = useWindowDimensions();
  if (image === null) return null;
  const scale = Math.min(width / image.width, (height * 0.8) / image.height);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} transparent={false}>
      <SafeAreaView className="flex-1 bg-black">
        <View className="flex-row justify-end px-2">
          <Button label={t('common.close')} variant="ghost" onPress={onClose} />
        </View>
        <View className="flex-1 items-center justify-center">
          <Image
            source={{ uri: image.url }}
            accessibilityLabel={t('chat.photo.viewer')}
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            style={{ width: image.width * scale, height: image.height * scale }}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}
