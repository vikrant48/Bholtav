import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { SELL_PHOTO_LIMITS } from '@bholtav/validation';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { LocalPhoto, PickOutcome } from '@/lib/sell/local-media';
import { type PhotoItem, photoPreviewUri } from '@/lib/sell/photo-items';
import { useSellDevice } from '@/lib/sell/sell-device';
import type { PhotoUploads } from '@/lib/sell/use-photo-uploads';
import { CropEditor } from './crop-editor';
import { ProgressBar, UploadStatusText } from './upload-status';

function SmallButton({
  label,
  text = label,
  onPress,
  disabled = false,
  tone = 'default',
}: {
  /** What screen readers say. */
  label: string;
  /** What the button shows (shorter than `label`, e.g. an arrow). */
  text?: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 min-w-11 items-center justify-center rounded-md border px-3 ${
        tone === 'danger'
          ? 'border-danger dark:border-danger-dark'
          : 'border-border-strong dark:border-border-strong-dark'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      <Text
        className={`text-sm font-medium ${
          tone === 'danger' ? 'text-danger dark:text-danger-dark' : 'text-text dark:text-text-dark'
        }`}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function PhotoCard({
  item,
  index,
  count,
  uploads,
  onCrop,
  readOnly,
}: {
  item: PhotoItem;
  index: number;
  count: number;
  uploads: PhotoUploads;
  onCrop: (item: PhotoItem) => void;
  readOnly: boolean;
}) {
  const { t, translateCode } = useI18n();
  const uri = photoPreviewUri(item);
  const label = t('sell.photos.photo_label', { index: index + 1 });
  return (
    <View
      testID={`photo-${String(index + 1)}`}
      className="gap-2 rounded-lg border border-border bg-surface p-2 dark:border-border-dark dark:bg-surface-dark"
    >
      <View className="flex-row gap-3">
        <View className="h-24 w-24 overflow-hidden rounded-md bg-border dark:bg-border-dark">
          {uri === null ? null : (
            <Image
              source={{ uri }}
              accessibilityLabel={label}
              accessibilityIgnoresInvertColors
              className="h-full w-full"
              resizeMode="cover"
            />
          )}
        </View>
        <View className="flex-1 justify-center gap-1">
          <Text className="text-base font-medium text-text dark:text-text-dark">
            {label}
            {index === 0 ? ` · ${t('sell.photos.cover')}` : ''}
          </Text>
          {item.state === 'ready' ? (
            <Text className="text-xs text-text-muted dark:text-text-muted-dark">
              {t('sell.upload.done')}
            </Text>
          ) : item.state === 'failed' ? (
            <Text
              accessibilityLiveRegion="polite"
              className="text-xs text-danger dark:text-danger-dark"
            >
              {`${t('sell.upload.failed')}: ${translateCode(item.errorCode ?? 'common.error.unexpected')}`}
            </Text>
          ) : (
            <>
              <UploadStatusText state={item.state} progress={item.progress} />
              <ProgressBar progress={item.progress} label={label} />
            </>
          )}
        </View>
      </View>
      {readOnly ? null : (
        <View className="flex-row flex-wrap gap-2">
          {item.state === 'failed' && item.retriable && item.local !== null ? (
            <SmallButton
              label={t('sell.upload.retry')}
              onPress={() => {
                uploads.retry(item.key);
              }}
            />
          ) : null}
          {index > 0 ? (
            <SmallButton
              label={t('sell.photos.set_cover')}
              onPress={() => {
                uploads.makeCover(item.key);
              }}
            />
          ) : null}
          <SmallButton
            label={t('sell.photos.move_left')}
            text="←"
            disabled={index === 0}
            onPress={() => {
              uploads.move(item.key, -1);
            }}
          />
          <SmallButton
            label={t('sell.photos.move_right')}
            text="→"
            disabled={index === count - 1}
            onPress={() => {
              uploads.move(item.key, 1);
            }}
          />
          {item.local === null ? null : (
            <SmallButton
              label={t('sell.photos.crop')}
              onPress={() => {
                onCrop(item);
              }}
            />
          )}
          <SmallButton
            label={
              item.state === 'uploading' || item.state === 'waiting'
                ? t('sell.upload.cancel')
                : t('sell.photos.remove')
            }
            text={
              item.state === 'uploading' || item.state === 'waiting'
                ? t('sell.upload.cancel')
                : t('common.remove')
            }
            tone="danger"
            onPress={() => {
              uploads.remove(item.key);
            }}
          />
        </View>
      )}
    </View>
  );
}

type PickProblem = 'denied_library' | 'denied_camera' | 'unreadable' | null;

/** Step 3: 3–10 photos, uploaded right away; reorder, cover, crop, remove. */
export function PhotosStep({
  uploads,
  error,
  readOnly,
}: {
  uploads: PhotoUploads;
  /** Translated issue of the step (too few photos…). */
  error: string | undefined;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const device = useSellDevice();
  const [problem, setProblem] = useState<PickProblem>(null);
  const [picking, setPicking] = useState(false);
  const [cropping, setCropping] = useState<{ key: string; photo: LocalPhoto } | null>(null);

  const count = uploads.items.length;
  const room = SELL_PHOTO_LIMITS.max - count;

  const add = async (
    pick: () => Promise<PickOutcome<LocalPhoto[]>>,
    denied: Exclude<PickProblem, 'unreadable' | null>,
  ) => {
    setProblem(null);
    setPicking(true);
    try {
      const outcome = await pick();
      if (outcome.status === 'ok') uploads.add(outcome.value.slice(0, room));
      else if (outcome.status === 'denied') setProblem(denied);
      else if (outcome.status === 'error') setProblem('unreadable');
    } finally {
      setPicking(false);
    }
  };

  const missing =
    SELL_PHOTO_LIMITS.min - uploads.items.filter((item) => item.media !== null).length;

  return (
    <View className="gap-4">
      <Heading
        title={t('sell.photos.title')}
        subtitle={t('sell.photos.subtitle')}
        info={t('sell.photos.tips')}
      />
      <Text
        accessibilityLiveRegion="polite"
        className="text-base font-medium text-text dark:text-text-dark"
      >
        {t('sell.photos.count', { count, max: SELL_PHOTO_LIMITS.max })}
        {missing > 0 ? ` · ${t('sell.photos.need_more', { count: missing })}` : ''}
      </Text>

      {error === undefined ? null : <Notice message={error} />}
      {problem === null ? null : (
        <Notice
          message={
            problem === 'denied_library'
              ? t('sell.photos.library_denied')
              : problem === 'denied_camera'
                ? t('sell.photos.camera_denied')
                : t('sell.photos.unreadable')
          }
        />
      )}

      {readOnly ? null : room > 0 ? (
        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button
              label={t('sell.photos.choose')}
              loading={picking}
              onPress={() => {
                void add(() => device.pickPhotos(room), 'denied_library');
              }}
            />
          </View>
          <View className="flex-1">
            <Button
              label={t('sell.photos.take')}
              variant="secondary"
              disabled={picking}
              onPress={() => {
                void add(() => device.takePhoto(), 'denied_camera');
              }}
            />
          </View>
        </View>
      ) : (
        <Notice tone="info" message={t('sell.photos.limit_reached')} />
      )}

      <View className="gap-3">
        {uploads.items.map((item, index) => (
          <PhotoCard
            key={item.key}
            item={item}
            index={index}
            count={count}
            uploads={uploads}
            readOnly={readOnly}
            onCrop={(chosen) => {
              if (chosen.local !== null) setCropping({ key: chosen.key, photo: chosen.local });
            }}
          />
        ))}
      </View>

      {cropping === null ? null : (
        <CropEditor
          key={cropping.photo.uri}
          photo={cropping.photo}
          onCancel={() => {
            setCropping(null);
          }}
          onApply={(photo) => {
            // An unchanged photo is not uploaded again.
            if (photo.uri !== cropping.photo.uri) uploads.replace(cropping.key, photo);
            setCropping(null);
          }}
        />
      )}
    </View>
  );
}
