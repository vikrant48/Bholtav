import type { PublicListing } from '@bholtav/api-client';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

type Video = NonNullable<PublicListing['video']>;

const VIDEO_STYLE = { width: '100%', aspectRatio: 16 / 9, borderRadius: 8 } as const;

/** The player, created only once the buyer asks for the video (no download before that). */
function Player({ video, label }: { video: Video; label: string }) {
  const player = useVideoPlayer(video.streamUrl, (created) => {
    created.loop = false;
    created.play();
  });
  return (
    <VideoView
      player={player}
      nativeControls
      contentFit="contain"
      accessibilityLabel={label}
      style={{ ...VIDEO_STYLE, backgroundColor: '#000' }}
    />
  );
}

/** The listing's short video (HLS): its thumbnail first, playing only when tapped. */
export function ListingVideo({ video }: { video: Video }) {
  const { t } = useI18n();
  const [started, setStarted] = useState(false);
  const label = t('product.video.label');

  if (started) return <Player video={video} label={label} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        setStarted(true);
      }}
      style={VIDEO_STYLE}
      className="overflow-hidden bg-black"
    >
      <Image
        source={{ uri: video.thumbnailUrl }}
        accessible={false}
        accessibilityIgnoresInvertColors
        resizeMode="cover"
        style={{ width: '100%', height: '100%' }}
      />
      <View className="absolute inset-0 items-center justify-center">
        <View className="h-14 w-14 items-center justify-center rounded-full bg-black/60">
          <Text className="text-2xl text-white">▶</Text>
        </View>
      </View>
    </Pressable>
  );
}
