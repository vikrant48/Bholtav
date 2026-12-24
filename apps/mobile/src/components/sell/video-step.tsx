import { useEventListener } from 'expo';
import { useVideoPlayer } from 'expo-video';
import { MAX_VIDEO_BYTES } from '@bholtav/validation';
import { useState } from 'react';
import { ActivityIndicator, Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { LocalVideo, PickOutcome } from '@/lib/sell/local-media';
import { useSellDevice } from '@/lib/sell/sell-device';
import type { VideoUpload } from '@/lib/sell/use-video-upload';
import { ProgressBar } from './upload-status';
import { VideoTrimmer } from './video-trimmer';

/** Reads a video's length with a player when the picker did not report it. */
function DurationProbe({
  uri,
  onDuration,
}: {
  uri: string;
  onDuration: (seconds: number | null) => void;
}) {
  const player = useVideoPlayer(uri, (created) => {
    created.muted = true;
  });
  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay') onDuration(player.duration > 0 ? player.duration : null);
    else if (status === 'error') onDuration(null);
  });
  return null;
}

type Problem = 'too_short' | 'too_long' | 'too_large' | 'unreadable' | 'permission_denied' | null;

const PROBLEM_KEY = {
  too_short: 'sell.video.too_short',
  too_long: 'sell.video.too_long',
  too_large: 'validation.media.video_too_large',
  unreadable: 'sell.video.unreadable',
  permission_denied: 'sell.video.permission_denied',
} as const;

/**
 * Step 4: record or pick a video, choose the 5–10 s clip, upload the file (with progress and
 * retries) and wait while Mux cuts and processes the clip.
 */
export function VideoStep({
  video,
  error,
  readOnly,
}: {
  video: VideoUpload;
  /** Translated issue of the step (video missing…). */
  error: string | undefined;
  readOnly: boolean;
}) {
  const { t, translateCode } = useI18n();
  const device = useSellDevice();
  const [problem, setProblem] = useState<Problem>(null);
  const [probing, setProbing] = useState<LocalVideo | null>(null);
  const [picking, setPicking] = useState(false);
  const { state } = video;

  const acceptSource = (source: LocalVideo, durationSeconds: number | null) => {
    if (source.byteSize !== null && source.byteSize > MAX_VIDEO_BYTES) {
      setProblem('too_large');
      return;
    }
    if (durationSeconds === null) {
      setProblem('unreadable');
      return;
    }
    setProblem(video.choose({ ...source, durationSeconds }));
  };

  const pick = async (from: () => Promise<PickOutcome<LocalVideo>>) => {
    setProblem(null);
    setPicking(true);
    try {
      const outcome = await from();
      if (outcome.status === 'ok') {
        if (outcome.value.durationSeconds === null) setProbing(outcome.value);
        else acceptSource(outcome.value, outcome.value.durationSeconds);
      } else if (outcome.status === 'denied') setProblem('permission_denied');
      else if (outcome.status === 'error') setProblem('unreadable');
    } finally {
      setPicking(false);
    }
  };

  const pickButtons = (replace: boolean) =>
    readOnly ? null : (
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            label={t('sell.video.pick')}
            variant={replace ? 'secondary' : 'primary'}
            loading={picking}
            onPress={() => {
              void pick(() => device.pickVideo());
            }}
          />
        </View>
        <View className="flex-1">
          <Button
            label={t('sell.video.record')}
            variant="secondary"
            disabled={picking}
            onPress={() => {
              void pick(() => device.recordVideo());
            }}
          />
        </View>
      </View>
    );

  return (
    <View className="gap-4">
      <Heading title={t('sell.video.title')} info={t('sell.video.subtitle')} />
      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {t('sell.video.requirement')}
      </Text>
      {error === undefined || state.kind !== 'empty' ? null : <Notice message={error} />}
      {problem === null ? null : <Notice message={t(PROBLEM_KEY[problem])} />}
      {probing === null ? null : (
        <DurationProbe
          uri={probing.uri}
          onDuration={(seconds) => {
            setProbing(null);
            acceptSource(probing, seconds);
          }}
        />
      )}

      {state.kind === 'empty' ? pickButtons(false) : null}

      {state.kind === 'trimming' ? (
        <View className="gap-3">
          <VideoTrimmer
            source={state.source}
            clip={state.clip}
            onClipChange={video.setClip}
            disabled={readOnly}
          />
          {readOnly ? null : <Button label={t('sell.video.use_clip')} onPress={video.upload} />}
          {pickButtons(true)}
        </View>
      ) : null}

      {state.kind === 'uploading' ? (
        <View className="gap-2">
          <Text
            accessibilityLiveRegion="polite"
            className="text-base text-text dark:text-text-dark"
          >
            {t('sell.upload.progress', { percent: Math.round(state.progress * 100) })}
          </Text>
          <ProgressBar progress={state.progress} label={t('sell.step.video')} />
          <Button label={t('sell.upload.cancel')} variant="ghost" onPress={video.cancel} />
        </View>
      ) : null}

      {state.kind === 'processing' ? (
        <View className="items-center gap-3 py-4">
          <ActivityIndicator accessibilityLabel={t('sell.upload.processing')} />
          <Text
            accessibilityLiveRegion="polite"
            className="text-center text-base text-text dark:text-text-dark"
          >
            {t('sell.video.processing')}
          </Text>
        </View>
      ) : null}

      {state.kind === 'ready' ? (
        <View className="gap-3">
          {state.media.video === null ? null : (
            <Image
              source={{ uri: state.media.video.thumbnailUrl }}
              accessibilityLabel={t('sell.video.thumbnail')}
              accessibilityIgnoresInvertColors
              className="w-full rounded-lg bg-border dark:bg-border-dark"
              style={{ aspectRatio: 16 / 9 }}
              resizeMode="cover"
            />
          )}
          <Notice tone="success" message={t('sell.video.ready')} />
          {pickButtons(true)}
        </View>
      ) : null}

      {state.kind === 'failed' ? (
        <View className="gap-3">
          <Notice message={`${t('sell.video.failed')} ${translateCode(state.code)}`} />
          {state.retriable && state.source !== null && !readOnly ? (
            <Button label={t('sell.upload.retry')} onPress={video.retry} />
          ) : null}
          {pickButtons(true)}
        </View>
      ) : null}
    </View>
  );
}
