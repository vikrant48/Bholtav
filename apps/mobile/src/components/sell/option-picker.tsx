import { useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { ChoiceOption } from './choice-group';

/** Lists with more options than this get a search box. */
const SEARCH_FROM = 12;

/**
 * One choice from a long list (brands, models…): a field that opens a full-screen list. Tapping
 * the chosen option again clears it when `allowClear` is set.
 */
export function OptionPicker<T extends string>({
  label,
  options,
  value,
  onChange,
  allowClear = false,
  error,
  note,
  disabled = false,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T | null) => void;
  allowClear?: boolean;
  error?: string | undefined;
  note?: string | undefined;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = options.find((option) => option.value === value);
  const needle = query.trim().toLocaleLowerCase();
  const shown =
    needle === ''
      ? options
      : options.filter((option) => option.label.toLocaleLowerCase().includes(needle));

  return (
    <View className="gap-1">
      <Text className="text-sm font-medium text-text dark:text-text-dark">
        {label}
        {note === undefined ? null : (
          <Text className="text-text-muted dark:text-text-muted-dark"> · {note}</Text>
        )}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: selected?.label ?? t('sell.details.select_placeholder') }}
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => {
          setQuery('');
          setOpen(true);
        }}
        className={`min-h-12 justify-center rounded-lg border bg-surface px-3 dark:bg-surface-dark ${
          error === undefined
            ? 'border-border-strong dark:border-border-strong-dark'
            : 'border-danger dark:border-danger-dark'
        }`}
      >
        <Text
          className={`text-base ${
            selected === undefined
              ? 'text-text-muted dark:text-text-muted-dark'
              : 'text-text dark:text-text-dark'
          }`}
        >
          {selected?.label ?? t('sell.details.select_placeholder')}
        </Text>
      </Pressable>
      {error === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          className="text-sm text-danger dark:text-danger-dark"
        >
          {error}
        </Text>
      )}

      <Modal
        visible={open}
        animationType="slide"
        onRequestClose={() => {
          setOpen(false);
        }}
      >
        <SafeAreaView className="flex-1 gap-3 bg-background px-6 py-4 dark:bg-background-dark">
          <Text
            accessibilityRole="header"
            className="text-2xl font-bold text-text dark:text-text-dark"
          >
            {label}
          </Text>
          {options.length > SEARCH_FROM ? (
            <TextField
              label={t('sell.details.search')}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
          ) : null}
          <FlatList
            data={shown}
            keyExtractor={(option) => option.value}
            accessibilityRole="radiogroup"
            accessibilityLabel={label}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const checked = item.value === value;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked }}
                  onPress={() => {
                    onChange(checked && allowClear ? null : item.value);
                    setOpen(false);
                  }}
                  className={`min-h-12 justify-center border-b border-border px-2 dark:border-border-dark ${
                    checked ? 'bg-surface dark:bg-surface-dark' : ''
                  }`}
                >
                  <Text
                    className={`text-base ${
                      checked
                        ? 'font-semibold text-primary dark:text-primary-dark'
                        : 'text-text dark:text-text-dark'
                    }`}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            }}
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={() => {
              setOpen(false);
            }}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}
