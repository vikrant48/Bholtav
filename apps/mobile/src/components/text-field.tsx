import { Text, TextInput, type TextInputProps, View } from 'react-native';
import { useThemeColors } from '@/lib/theme';

export interface TextFieldProps extends Omit<TextInputProps, 'className'> {
  label: string;
  /** Shown under the field while there is no error. */
  hint?: string | undefined;
  /** Translated error text; also announced to screen readers. */
  error?: string | undefined;
  /** Text shown before the input, e.g. a country code. */
  prefix?: string;
}

/** A labelled text input with hint and error text. */
export function TextField({ label, hint, error, prefix, ...inputProps }: TextFieldProps) {
  const colors = useThemeColors();
  const helper = error ?? hint;
  return (
    <View className="gap-1">
      <Text className="text-sm font-medium text-text dark:text-text-dark">{label}</Text>
      <View
        className={`min-h-12 flex-row items-center rounded-lg border bg-surface px-3 dark:bg-surface-dark ${
          error === undefined
            ? 'border-border-strong dark:border-border-strong-dark'
            : 'border-danger dark:border-danger-dark'
        }`}
      >
        {prefix === undefined ? null : (
          <Text className="mr-2 text-base text-text-muted dark:text-text-muted-dark">{prefix}</Text>
        )}
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={helper}
          className="min-h-12 flex-1 text-base text-text dark:text-text-dark"
          placeholderTextColor={colors.textMuted}
          {...inputProps}
        />
      </View>
      {helper === undefined ? null : (
        <Text
          accessibilityLiveRegion={error === undefined ? 'none' : 'polite'}
          className={`text-sm ${
            error === undefined
              ? 'text-text-muted dark:text-text-muted-dark'
              : 'text-danger dark:text-danger-dark'
          }`}
        >
          {helper}
        </Text>
      )}
    </View>
  );
}
