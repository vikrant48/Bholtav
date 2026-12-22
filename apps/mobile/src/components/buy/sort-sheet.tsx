import { SEARCH_SORTS, type SearchSort } from '@bholtav/validation';
import { Modal, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { useI18n } from '@/lib/i18n/i18n-context';

/** Choose how results are sorted. "Nearest first" needs a location. */
export function SortSheet({
  visible,
  value,
  hasLocation,
  onChange,
  onClose,
}: {
  visible: boolean;
  value: SearchSort;
  hasLocation: boolean;
  onChange: (sort: SearchSort) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.close')}
        onPress={onClose}
        className="flex-1 bg-black/40"
      />
      <View className="gap-2 rounded-t-2xl bg-background px-6 pb-8 pt-4 dark:bg-background-dark">
        <Text
          accessibilityRole="header"
          className="text-xl font-bold text-text dark:text-text-dark"
        >
          {t('search.sort.title')}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('search.sort.title')}>
          {SEARCH_SORTS.map((sort) => {
            const checked = sort === value;
            const disabled = sort === 'nearest' && !hasLocation;
            const label = t(`search.sort.${sort}` as const);
            return (
              <Pressable
                key={sort}
                accessibilityRole="radio"
                // The option's name only: the reason it is disabled is read as the hint.
                accessibilityLabel={label}
                accessibilityState={{ checked, disabled }}
                accessibilityHint={disabled ? t('search.sort.nearest_needs_location') : undefined}
                disabled={disabled}
                onPress={() => {
                  onChange(sort);
                  onClose();
                }}
                className={`min-h-12 justify-center border-b border-border px-2 dark:border-border-dark ${
                  disabled ? 'opacity-50' : ''
                }`}
              >
                <Text
                  className={`text-base ${
                    checked
                      ? 'font-semibold text-primary dark:text-primary-dark'
                      : 'text-text dark:text-text-dark'
                  }`}
                >
                  {label}
                </Text>
                {disabled ? (
                  <Text className="text-sm text-text-muted dark:text-text-muted-dark">
                    {t('search.sort.nearest_needs_location')}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Button label={t('common.close')} variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}
