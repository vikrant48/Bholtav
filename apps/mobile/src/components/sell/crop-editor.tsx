import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, PanResponder, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';
import {
  CROP_ASPECTS,
  type CropAspect,
  type CropCorner,
  fitSize,
  initialCrop,
  isWholeImage,
  moveCrop,
  type Rect,
  resizeCrop,
  scaleCrop,
  type Size,
  toImageCrop,
} from '@/lib/sell/crop-geometry';
import type { LocalPhoto } from '@/lib/sell/local-media';
import { useSellDevice } from '@/lib/sell/sell-device';
import { SingleChoice } from './choice-group';

const ASPECT_LABEL = {
  free: 'sell.crop.aspect_free',
  square: 'sell.crop.aspect_square',
  four_three: 'sell.crop.aspect_4_3',
} as const satisfies Record<CropAspect, string>;

const HANDLE = 28;

/** A pan gesture; the latest callbacks are used (they read the current crop box). */
function useDrag(onStart: () => void, onMove: (dx: number, dy: number) => void) {
  const handlers = useRef({ onStart, onMove });
  useEffect(() => {
    handlers.current = { onStart, onMove };
  });
  // The callbacks run on touches, never during render, so reading refs there is safe.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        handlers.current.onStart();
      },
      onPanResponderMove: (_event, gesture) => {
        handlers.current.onMove(gesture.dx, gesture.dy);
      },
    }),
  );
  return responder;
}

function CornerHandle({
  corner,
  onStart,
  onMove,
}: {
  corner: CropCorner;
  onStart: () => void;
  onMove: (corner: CropCorner, dx: number, dy: number) => void;
}) {
  const responder = useDrag(onStart, (dx, dy) => {
    onMove(corner, dx, dy);
  });
  const left = corner === 'topLeft' || corner === 'bottomLeft';
  const top = corner === 'topLeft' || corner === 'topRight';
  return (
    <View
      {...responder.panHandlers}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        width: HANDLE,
        height: HANDLE,
        ...(left ? { left: -HANDLE / 2 } : { right: -HANDLE / 2 }),
        ...(top ? { top: -HANDLE / 2 } : { bottom: -HANDLE / 2 }),
      }}
      className="rounded-full border-2 border-white bg-primary dark:bg-primary-dark"
    />
  );
}

/**
 * Crop a photo before it is uploaded: move and resize the box (or use the screen reader's
 * adjust actions), choose free / 1:1 / 4:3 and turn the photo by 90°.
 */
export function CropEditor({
  photo,
  onCancel,
  onApply,
}: {
  photo: LocalPhoto;
  onCancel: () => void;
  onApply: (photo: LocalPhoto) => void;
}) {
  const { t } = useI18n();
  const device = useSellDevice();
  const [working, setWorking] = useState(photo);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [aspect, setAspect] = useState<CropAspect>('free');
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = useRef<Rect | null>(null);

  const display = fitSize(working, box);
  const crop = rect ?? initialCrop(display, aspect);

  const onStart = () => {
    start.current = crop;
  };
  const moveResponder = useDrag(onStart, (dx, dy) => {
    if (start.current !== null) setRect(moveCrop(start.current, dx, dy, display));
  });
  const onCornerMove = (corner: CropCorner, dx: number, dy: number) => {
    if (start.current !== null) {
      setRect(resizeCrop(start.current, corner, dx, dy, display, aspect));
    }
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const rotate = () =>
    run(async () => {
      setWorking(await device.rotatePhoto(working));
      setRect(null);
    });

  const apply = () =>
    run(async () => {
      if (display.width === 0 || isWholeImage(crop, display)) {
        onApply(working);
        return;
      }
      onApply(await device.cropPhoto(working, toImageCrop(crop, display, working)));
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel}>
      <SafeAreaView className="flex-1 gap-3 bg-background px-4 py-4 dark:bg-background-dark">
        <Heading title={t('sell.crop.title')} />
        <View
          className="flex-1 items-center justify-center"
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            setBox({ width, height });
            setRect(null);
          }}
        >
          {display.width > 0 ? (
            <View style={{ width: display.width, height: display.height }}>
              <Image
                source={{ uri: working.uri }}
                style={{ width: display.width, height: display.height }}
                accessibilityIgnoresInvertColors
                accessible={false}
              />
              <View
                {...moveResponder.panHandlers}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={t('sell.crop.area')}
                accessibilityActions={[
                  { name: 'increment', label: t('sell.crop.grow') },
                  { name: 'decrement', label: t('sell.crop.shrink') },
                ]}
                onAccessibilityAction={(event) => {
                  const factor = event.nativeEvent.actionName === 'increment' ? 1.1 : 0.9;
                  setRect(scaleCrop(crop, factor, display));
                }}
                style={{
                  position: 'absolute',
                  left: crop.x,
                  top: crop.y,
                  width: crop.width,
                  height: crop.height,
                }}
                className="border-2 border-white"
              >
                {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((corner) => (
                  <CornerHandle
                    key={corner}
                    corner={corner}
                    onStart={onStart}
                    onMove={onCornerMove}
                  />
                ))}
              </View>
            </View>
          ) : null}
          {busy ? (
            <ActivityIndicator className="absolute" accessibilityLabel={t('common.loading')} />
          ) : null}
        </View>

        {failed ? <Notice message={t('sell.photos.unreadable')} /> : null}

        <SingleChoice
          label={t('sell.crop.aspect')}
          options={CROP_ASPECTS.map((value) => ({ value, label: t(ASPECT_LABEL[value]) }))}
          value={aspect}
          onChange={(next) => {
            if (next === null) return;
            setAspect(next);
            setRect(null);
          }}
          disabled={busy}
        />
        <View className="flex-row gap-2">
          <View className="flex-1">
            <Button
              label={t('sell.crop.rotate')}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                void rotate();
              }}
            />
          </View>
          <View className="flex-1">
            <Button
              label={t('sell.crop.reset')}
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setWorking(photo);
                setAspect('free');
                setRect(null);
              }}
            />
          </View>
        </View>
        <Button
          label={t('sell.crop.apply')}
          loading={busy}
          onPress={() => {
            void apply();
          }}
        />
        <Button label={t('common.cancel')} variant="ghost" disabled={busy} onPress={onCancel} />
      </SafeAreaView>
    </Modal>
  );
}
