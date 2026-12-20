import { ActivityIndicator, Pressable, Text } from 'react-native';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  /** Shows a spinner and blocks presses. */
  loading?: boolean;
  /** Read by screen readers instead of the label (when the label alone is not enough). */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}

const containerByVariant: Record<ButtonVariant, string> = {
  primary: 'bg-primary dark:bg-primary-dark',
  secondary:
    'border border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark',
  ghost: 'bg-transparent',
  danger: 'bg-danger dark:bg-danger-dark',
};

const textByVariant: Record<ButtonVariant, string> = {
  primary: 'text-on-primary dark:text-on-primary-dark',
  secondary: 'text-text dark:text-text-dark',
  ghost: 'text-primary dark:text-primary-dark',
  danger: 'text-on-danger dark:text-on-danger-dark',
};

/** A full-width button with a 48 px touch target. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      className={`min-h-12 flex-row items-center justify-center gap-2 rounded-lg px-4 py-3 active:opacity-80 ${containerByVariant[variant]} ${inactive ? 'opacity-50' : ''}`}
    >
      {loading ? <ActivityIndicator size="small" className={textByVariant[variant]} /> : null}
      <Text className={`text-center text-base font-semibold ${textByVariant[variant]}`}>
        {label}
      </Text>
    </Pressable>
  );
}
