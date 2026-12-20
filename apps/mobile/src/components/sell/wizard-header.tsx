import { SELL_STEPS, type SellStep, sellStepIndex } from '@bholtav/validation';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { AutoSaveStatus } from '@/lib/sell/use-auto-save';

/** "Saving…", "All changes saved", "Couldn't save – Retry" (announced to screen readers). */
export function SaveStatus({ status, onRetry }: { status: AutoSaveStatus; onRetry: () => void }) {
  const { t } = useI18n();
  const text =
    status === 'saving' || status === 'pending'
      ? t('sell.save.saving')
      : status === 'saved'
        ? t('sell.save.saved')
        : status === 'error'
          ? t('sell.save.failed')
          : null;
  return (
    <View accessibilityLiveRegion="polite" className="min-h-6 flex-row items-center gap-2">
      {text === null ? null : (
        <Text
          testID="save-status"
          className={`text-sm ${
            status === 'error'
              ? 'text-danger dark:text-danger-dark'
              : 'text-text-muted dark:text-text-muted-dark'
          }`}
        >
          {text}
        </Text>
      )}
      {status === 'error' ? (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          className="min-h-11 justify-center px-2"
        >
          <Text className="text-sm font-semibold text-primary dark:text-primary-dark">
            {t('sell.save.retry')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * "Step n of 7 · Name", a progress bar and the steps: earlier steps and steps already reached can
 * be opened directly.
 */
export function WizardProgress({
  step,
  reachable,
  onOpen,
}: {
  step: SellStep;
  /** Whether a step can be opened now. */
  reachable: (step: SellStep) => boolean;
  onOpen: (step: SellStep) => void;
}) {
  const { t } = useI18n();
  const current = sellStepIndex(step) + 1;
  const total = SELL_STEPS.length;
  return (
    <View className="gap-2">
      <Text className="text-sm font-medium text-text dark:text-text-dark">
        {`${t('sell.progress', { current, total })} · ${t(`sell.step.${step}` as const)}`}
      </Text>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={t('sell.progress_label')}
        accessibilityValue={{ min: 1, max: total, now: current }}
        className="h-1.5 w-full overflow-hidden rounded-full bg-border dark:bg-border-dark"
      >
        <View
          className="h-full rounded-full bg-primary dark:bg-primary-dark"
          style={{ width: `${String((current / total) * 100)}%` }}
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        {SELL_STEPS.map((candidate, index) => {
          const selected = candidate === step;
          const enabled = !selected && reachable(candidate);
          return (
            <Pressable
              key={candidate}
              accessibilityRole="button"
              accessibilityLabel={`${String(index + 1)}. ${t(`sell.step.${candidate}` as const)}`}
              accessibilityState={{ selected, disabled: !enabled && !selected }}
              disabled={!enabled}
              onPress={() => {
                onOpen(candidate);
              }}
              className={`min-h-11 justify-center rounded-full border px-3 ${
                selected
                  ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
                  : 'border-border-strong dark:border-border-strong-dark'
              } ${!enabled && !selected ? 'opacity-40' : ''}`}
            >
              <Text
                className={`text-sm ${
                  selected
                    ? 'font-semibold text-on-primary dark:text-on-primary-dark'
                    : 'text-text dark:text-text-dark'
                }`}
              >
                {t(`sell.step.${candidate}` as const)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
