import { Children, Fragment, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

/** A titled group of rows on one card (Settings, Profile). */
export function SettingsSection({ title, children }: { title?: string; children: ReactNode }) {
  const rows = Children.toArray(children).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <View className="gap-2">
      {title === undefined ? null : (
        <Text
          accessibilityRole="header"
          className="px-1 text-sm font-semibold uppercase text-text-muted dark:text-text-muted-dark"
        >
          {title}
        </Text>
      )}
      <View className="overflow-hidden rounded-lg border border-border bg-surface dark:border-border-dark dark:bg-surface-dark">
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : <View className="mx-4 h-px bg-border dark:bg-border-dark" />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * One tappable row: a label, an optional value or badge on the right and an arrow. `danger` rows
 * (delete account) are red and have no arrow.
 */
export function SettingsRow({
  label,
  value,
  onPress,
  tone = 'default',
  disabled = false,
}: {
  label: string;
  value?: string | undefined;
  onPress?: (() => void) | undefined;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}) {
  const danger = tone === 'danger';
  const content = (
    <>
      <Text
        className={`flex-1 text-base ${
          danger
            ? 'font-semibold text-danger dark:text-danger-dark'
            : 'text-text dark:text-text-dark'
        }`}
      >
        {label}
      </Text>
      {value === undefined ? null : (
        <Text className="text-base text-text-muted dark:text-text-muted-dark">{value}</Text>
      )}
      {onPress === undefined || danger ? null : (
        <Text
          importantForAccessibility="no"
          accessibilityElementsHidden
          className="text-xl text-text-muted dark:text-text-muted-dark"
        >
          ›
        </Text>
      )}
    </>
  );
  const className = `min-h-14 flex-row items-center gap-3 px-4 py-3 ${disabled ? 'opacity-50' : ''}`;
  if (onPress === undefined) return <View className={className}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value === undefined ? label : `${label}, ${value}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`${className} active:bg-background dark:active:bg-background-dark`}
    >
      {content}
    </Pressable>
  );
}

/** A card with a setting control inside (language, theme) between the rows. */
export function SettingsPanel({ children }: { children: ReactNode }) {
  return <View className="gap-2 px-4 py-3">{children}</View>;
}
