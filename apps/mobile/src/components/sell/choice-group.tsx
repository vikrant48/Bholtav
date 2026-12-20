import { Pressable, Text, View } from 'react-native';

export interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
}

function Chip({
  label,
  hint,
  selected,
  role,
  onPress,
  disabled,
}: {
  label: string;
  hint: string | undefined;
  selected: boolean;
  role: 'radio' | 'checkbox';
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 justify-center rounded-lg border px-4 py-2 ${
        selected
          ? 'border-primary bg-primary dark:border-primary-dark dark:bg-primary-dark'
          : 'border-border-strong bg-surface dark:border-border-strong-dark dark:bg-surface-dark'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <Text
        className={`text-base font-medium ${
          selected ? 'text-on-primary dark:text-on-primary-dark' : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
      {hint === undefined ? null : (
        <Text
          className={`text-sm ${
            selected
              ? 'text-on-primary dark:text-on-primary-dark'
              : 'text-text-muted dark:text-text-muted-dark'
          }`}
        >
          {hint}
        </Text>
      )}
    </Pressable>
  );
}

function GroupLabel({ label, required }: { label: string; required: string | undefined }) {
  return (
    <Text className="text-sm font-medium text-text dark:text-text-dark">
      {label}
      {required === undefined ? null : (
        <Text className="text-text-muted dark:text-text-muted-dark"> · {required}</Text>
      )}
    </Text>
  );
}

function ErrorText({ error }: { error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <Text accessibilityLiveRegion="polite" className="text-sm text-danger dark:text-danger-dark">
      {error}
    </Text>
  );
}

/**
 * One choice from a few options (radio buttons drawn as chips). With `allowClear`, tapping the
 * chosen option again clears it (optional fields).
 */
export function SingleChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  allowClear = false,
  layout = 'wrap',
  error,
  note,
  disabled = false,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T | null) => void;
  allowClear?: boolean;
  layout?: 'wrap' | 'column';
  error?: string | undefined;
  /** E.g. "Required" / "Optional", after the label. */
  note?: string | undefined;
  disabled?: boolean;
}) {
  return (
    <View className="gap-2">
      <GroupLabel label={label} required={note} />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        className={layout === 'wrap' ? 'flex-row flex-wrap gap-2' : 'gap-2'}
      >
        {options.map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            hint={option.hint}
            selected={option.value === value}
            role="radio"
            disabled={disabled}
            onPress={() => {
              onChange(option.value === value && allowClear ? null : option.value);
            }}
          />
        ))}
      </View>
      <ErrorText error={error} />
    </View>
  );
}

/** Several choices (checkboxes drawn as chips). */
export function MultiChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  error,
  note,
  disabled = false,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: readonly T[];
  onChange: (value: T[]) => void;
  error?: string | undefined;
  note?: string | undefined;
  disabled?: boolean;
}) {
  return (
    <View className="gap-2">
      <GroupLabel label={label} required={note} />
      <View accessibilityLabel={label} className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = value.includes(option.value);
          return (
            <Chip
              key={option.value}
              label={option.label}
              hint={option.hint}
              selected={selected}
              role="checkbox"
              disabled={disabled}
              onPress={() => {
                onChange(
                  selected
                    ? value.filter((item) => item !== option.value)
                    : // Keep the options' order, whatever order they were tapped in.
                      options
                        .map((candidate) => candidate.value)
                        .filter((item) => item === option.value || value.includes(item)),
                );
              }}
            />
          );
        })}
      </View>
      <ErrorText error={error} />
    </View>
  );
}
