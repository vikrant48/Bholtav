/* eslint-disable react-hooks/immutability -- expo-video's player is a native object that is
   configured and controlled by assigning its properties (its documented API). */
import {
  MAX_SOURCE_VIDEO_SECONDS,
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
  type VideoClip,
} from '@bholtav/validation';
import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { PanResponder, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { SourceVideo } from '@/lib/sell/use-video-upload';

/** `75.5` → `1:15.5`; whole seconds without the decimal. */
export function formatClock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  const whole = Number.isInteger(rest);
  const text = whole ? String(rest) : rest.toFixed(1);
  return `${String(minutes)}:${rest < 10 ? '0' : ''}${text}`;
}

function Stepper({
  label,
  value,
  lessLabel,
  moreLabel,
  onLess,
  onMore,
  lessDisabled,
  moreDisabled,
}: {
  label: string;
  value: string;
  lessLabel: string;
  moreLabel: string;
  onLess: () => void;
  onMore: () => void;
  lessDisabled: boolean;
  moreDisabled: boolean;
}) {
  const button = (text: string, a11y: string, onPress: () => void, disabled: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`h-12 w-12 items-center justify-center rounded-lg border border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark ${
        disabled ? 'opacity-40' : ''
      }`}
    >
      <Text className="text-xl font-semibold text-text dark:text-text-dark">{text}</Text>
    </Pressable>
  );
  return (
    <View className="flex-row items-center justify-between gap-3">
      <View className="flex-1">
        <Text className="text-sm font-medium text-text dark:text-text-dark">{label}</Text>
        <Text className="text-base text-text-muted dark:text-text-muted-dark">{value}</Text>
      </View>
      {button('−', lessLabel, onLess, lessDisabled)}
      {button('+', moreLabel, onMore, moreDisabled)}
    </View>
  );
}

/** A bar for the whole video with the clip highlighted; drag (or adjust) to move the clip. */
function Timeline({
  duration,
  clip,
  onMove,
  label,
  valueText,
  disabled,
}: {
  duration: number;
  clip: VideoClip;
  onMove: (startSeconds: number) => void;
  label: string;
  valueText: string;
  disabled: boolean;
}) {
  const [width, setWidth] = useState(0);
  const latest = useRef({ width, duration, clip, onMove, disabled });
  useEffect(() => {
    latest.current = { width, duration, clip, onMove, disabled };
  });
  const startAtGrant = useRef(0);
  // The callbacks run on touches, never during render, so reading refs there is safe.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !latest.current.disabled,
      onMoveShouldSetPanResponder: () => !latest.current.disabled,
      onPanResponderGrant: () => {
        startAtGrant.current = latest.current.clip.startSeconds;
      },
      onPanResponderMove: (_event, gesture) => {
        const current = latest.current;
        if (current.width <= 0) return;
        current.onMove(startAtGrant.current + (gesture.dx / current.width) * current.duration);
      },
    }),
  );

  const usable = Math.min(duration, MAX_SOURCE_VIDEO_SECONDS);
  const left = usable > 0 ? (clip.startSeconds / usable) * width : 0;
  const span = usable > 0 ? ((clip.endSeconds - clip.startSeconds) / usable) * width : 0;

  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: valueText }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        onMove(clip.startSeconds + (event.nativeEvent.actionName === 'increment' ? 1 : -1));
      }}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      className="h-12 justify-center"
    >
      <View className="h-3 w-full rounded-full bg-border dark:bg-border-dark" />
      <View
        style={{ position: 'absolute', left, width: Math.max(span, 4), height: 24 }}
        className="rounded-md border-2 border-primary dark:border-primary-dark"
      />
    </View>
  );
}

/**
 * Pick the 5–10 seconds buyers will see: a muted preview that loops the chosen window, a timeline
 * to move it, and steppers for start and length (usable with a screen reader).
 */
export function VideoTrimmer({
  source,
  clip,
  onClipChange,
  disabled,
}: {
  source: SourceVideo;
  clip: VideoClip;
  onClipChange: (clip: VideoClip) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const player = useVideoPlayer(source.uri, (created) => {
    created.loop = false;
    created.muted = true;
    created.timeUpdateEventInterval = 0.25;
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  // Keep the preview inside the window: back to its start at its end.
  const clipWindow = useRef(clip);
  useEffect(() => {
    clipWindow.current = clip;
    player.currentTime = clip.startSeconds;
  }, [clip, player]);
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const { startSeconds, endSeconds } = clipWindow.current;
    if (currentTime >= endSeconds || currentTime < startSeconds - 0.5) {
      player.currentTime = startSeconds;
    }
  });
  useEventListener(player, 'playToEnd', () => {
    player.currentTime = clipWindow.current.startSeconds;
    player.play();
  });

  const length = clip.endSeconds - clip.startSeconds;
  const usable = Math.min(source.durationSeconds, MAX_SOURCE_VIDEO_SECONDS);
  const windowText = t('sell.video.window', {
    start: formatClock(clip.startSeconds),
    end: formatClock(clip.endSeconds),
  });
  const seconds = (value: number) =>
    t('sell.video.seconds', { seconds: Number.isInteger(value) ? value : value.toFixed(1) });
  const moveTo = (startSeconds: number) => {
    onClipChange({ startSeconds, endSeconds: startSeconds + length });
  };
  const resize = (newLength: number) => {
    onClipChange({ startSeconds: clip.startSeconds, endSeconds: clip.startSeconds + newLength });
  };

  return (
    <View className="gap-3">
      <Text
        accessibilityRole="header"
        className="text-lg font-semibold text-text dark:text-text-dark"
      >
        {t('sell.video.trim_title')}
      </Text>
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {t('sell.video.trim_hint')}
      </Text>
      <VideoView
        player={player}
        nativeControls={false}
        contentFit="contain"
        accessibilityLabel={t('sell.video.preview_label')}
        style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 8, backgroundColor: '#000' }}
      />
      <Button
        label={isPlaying ? t('sell.video.pause') : t('sell.video.play_clip')}
        variant="secondary"
        onPress={() => {
          if (isPlaying) player.pause();
          else {
            player.currentTime = clip.startSeconds;
            player.play();
          }
        }}
      />
      <Text
        accessibilityLiveRegion="polite"
        className="text-center text-base font-medium text-text dark:text-text-dark"
      >
        {windowText}
      </Text>
      <Timeline
        duration={source.durationSeconds}
        clip={clip}
        onMove={moveTo}
        label={t('sell.video.timeline')}
        valueText={windowText}
        disabled={disabled}
      />
      <Stepper
        label={t('sell.video.start')}
        value={formatClock(clip.startSeconds)}
        lessLabel={t('sell.video.start_earlier')}
        moreLabel={t('sell.video.start_later')}
        onLess={() => {
          moveTo(clip.startSeconds - 1);
        }}
        onMore={() => {
          moveTo(clip.startSeconds + 1);
        }}
        lessDisabled={disabled || clip.startSeconds <= 0}
        moreDisabled={disabled || clip.endSeconds >= usable}
      />
      <Stepper
        label={t('sell.video.length')}
        value={seconds(length)}
        lessLabel={t('sell.video.shorter')}
        moreLabel={t('sell.video.longer')}
        onLess={() => {
          resize(Math.max(MIN_VIDEO_SECONDS, Math.ceil(length) - 1));
        }}
        onMore={() => {
          resize(Math.min(MAX_VIDEO_SECONDS, Math.floor(length) + 1));
        }}
        lessDisabled={disabled || length <= MIN_VIDEO_SECONDS}
        moreDisabled={disabled || length >= Math.min(MAX_VIDEO_SECONDS, usable)}
      />
    </View>
  );
}
