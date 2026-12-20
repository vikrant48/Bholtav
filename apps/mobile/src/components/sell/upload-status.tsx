import { Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

/** A thin progress bar (0–1) with its value for screen readers. */
export function ProgressBar({ progress, label }: { progress: number; label: string }) {
  const percent = Math.round(Math.min(Math.max(progress, 0), 1) * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      className="h-1.5 w-full overflow-hidden rounded-full bg-border dark:bg-border-dark"
    >
      <View
        className="h-full rounded-full bg-primary dark:bg-primary-dark"
        style={{ width: `${String(percent)}%` }}
      />
    </View>
  );
}

/** Upload state text: "Waiting…", "Uploading 40%", "Processing…" (announced politely). */
export function UploadStatusText({
  state,
  progress,
}: {
  state: 'waiting' | 'uploading' | 'processing';
  progress: number;
}) {
  const { t } = useI18n();
  const text =
    state === 'waiting'
      ? t('sell.upload.waiting')
      : state === 'uploading'
        ? t('sell.upload.progress', { percent: Math.round(progress * 100) })
        : t('sell.upload.processing');
  return (
    <Text
      accessibilityLiveRegion="polite"
      className="text-xs text-text-muted dark:text-text-muted-dark"
    >
      {text}
    </Text>
  );
}
