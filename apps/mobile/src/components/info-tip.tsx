import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { useI18n } from '@/lib/i18n/i18n-context';

/**
 * A small circled "i". Tapping it opens a popup with longer help text, so screens show only the
 * essentials. `title` is the popup heading (usually the label the icon sits next to).
 */
export function InfoTip({ text, title }: { text: string; title?: string | undefined }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          title === undefined ? t('common.more_info') : `${t('common.more_info')}: ${title}`
        }
        hitSlop={12}
        onPress={() => {
          setOpen(true);
        }}
        className="h-6 w-6 items-center justify-center rounded-full border border-text-muted active:opacity-60 dark:border-text-muted-dark"
      >
        <Text className="text-xs font-bold text-text-muted dark:text-text-muted-dark">i</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          onPress={close}
          className="flex-1 items-center justify-center bg-black/50 px-6"
        >
          {/* Taps inside the card do not close it. */}
          <Pressable
            onPress={() => undefined}
            accessible={false}
            className="w-full max-w-md gap-4 rounded-lg bg-surface p-5 dark:bg-surface-dark"
          >
            {title === undefined ? null : (
              <Text
                accessibilityRole="header"
                className="text-lg font-bold text-text dark:text-text-dark"
              >
                {title}
              </Text>
            )}
            <Text className="text-base text-text dark:text-text-dark">{text}</Text>
            <Button label={t('common.close')} onPress={close} />
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** A label with an info icon after it (section titles, field labels). */
export function LabelWithInfo({
  label,
  info,
  className = 'text-sm font-medium text-text dark:text-text-dark',
  header = false,
}: {
  label: string;
  info: string;
  className?: string;
  header?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <Text accessibilityRole={header ? 'header' : undefined} className={`shrink ${className}`}>
        {label}
      </Text>
      <InfoTip text={info} title={label} />
    </View>
  );
}
