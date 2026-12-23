import { MAX_MESSAGE_LENGTH } from '@bholtav/validation';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useThemeColors } from '@/lib/theme';

/** The character count shows from this many characters on. */
const COUNT_FROM = MAX_MESSAGE_LENGTH - 200;

/** Message input with "Send a photo" and "Send"; the error (e.g. contact details) shows below. */
export function Composer({
  value,
  onChangeText,
  onSend,
  onAttachPhoto,
  onBlur,
  error,
  disabled = false,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onAttachPhoto: () => void;
  onBlur: () => void;
  /** Translated text, or null. */
  error: string | null;
  /** The chat cannot take messages (e.g. still loading). */
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const colors = useThemeColors();
  const length = Array.from(value).length;
  const canSend = !disabled && value.trim() !== '' && error === null;
  return (
    <View className="gap-1 border-t border-border bg-surface px-3 pb-2 pt-2 dark:border-border-dark dark:bg-surface-dark">
      <View className="flex-row items-end gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('chat.attach_photo')}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onAttachPhoto}
          className={`h-11 w-11 items-center justify-center rounded-full active:opacity-70 ${disabled ? 'opacity-40' : ''}`}
        >
          <Text className="text-2xl text-primary dark:text-primary-dark">+</Text>
        </Pressable>
        <TextInput
          accessibilityLabel={t('chat.composer.label')}
          accessibilityHint={error ?? undefined}
          placeholder={t('chat.composer.placeholder')}
          placeholderTextColor={colors.textMuted}
          value={value}
          onChangeText={onChangeText}
          onBlur={onBlur}
          editable={!disabled}
          multiline
          maxLength={MAX_MESSAGE_LENGTH}
          className={`max-h-32 min-h-11 flex-1 rounded-2xl border bg-background px-3 py-2 text-base text-text dark:bg-background-dark dark:text-text-dark ${
            error === null
              ? 'border-border-strong dark:border-border-strong-dark'
              : 'border-danger dark:border-danger-dark'
          }`}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('chat.send')}
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={onSend}
          className={`h-11 items-center justify-center rounded-full bg-primary px-4 active:opacity-80 dark:bg-primary-dark ${canSend ? '' : 'opacity-40'}`}
        >
          <Text className="text-base font-semibold text-on-primary dark:text-on-primary-dark">
            {t('chat.send')}
          </Text>
        </Pressable>
      </View>
      {error === null ? null : (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          testID="composer-error"
          className="px-1 text-sm text-danger dark:text-danger-dark"
        >
          {error}
        </Text>
      )}
      {length < COUNT_FROM ? null : (
        <Text className="px-1 text-right text-xs text-text-muted dark:text-text-muted-dark">
          {t('chat.composer.count', { count: length, max: MAX_MESSAGE_LENGTH })}
        </Text>
      )}
    </View>
  );
}
