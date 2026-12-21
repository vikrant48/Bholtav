import { CITIES, type City } from '@bholtav/validation';
import { useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { type BuyerLocation, type LocateOutcome, useBuyerLocation } from '@/lib/buy/buyer-location';
import { useI18n } from '@/lib/i18n/i18n-context';
import { localized } from '@/lib/sell/format';

/** Cities whose English or Hindi name contains the typed text. */
export function filterCities(query: string): readonly City[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return CITIES;
  return CITIES.filter(
    (city) =>
      city.name.en.toLocaleLowerCase().includes(needle) ||
      (city.name.hi?.includes(needle) ?? false) ||
      city.slug.includes(needle),
  );
}

/** "Near Pune", "Current location", "Near Koramangala, Bengaluru" or "All of India". */
export function useLocationLabel(): (location: BuyerLocation | null) => string {
  const { t, language } = useI18n();
  return (location) => {
    if (location === null) return t('browse.location.all_india');
    switch (location.source) {
      case 'city':
        return t('browse.location.near', { place: localized(location.city.name, language) });
      case 'current':
        return t('browse.location.current');
      case 'profile':
        return location.locality === null
          ? t('browse.location.current')
          : t('browse.location.near', { place: location.locality });
    }
  };
}

/** The buyer's location as a button that opens the location sheet. */
export function LocationButton() {
  const { t } = useI18n();
  const { location } = useBuyerLocation();
  const label = useLocationLabel();
  const [open, setOpen] = useState(false);
  const text = label(location);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('browse.location.title')}: ${text}`}
        accessibilityHint={t('browse.location.change')}
        onPress={() => {
          setOpen(true);
        }}
        className="min-h-11 flex-row items-center self-start rounded-full border border-border-strong bg-surface px-4 dark:border-border-strong-dark dark:bg-surface-dark"
      >
        <Text numberOfLines={1} className="text-sm font-medium text-text dark:text-text-dark">
          {text} ▾
        </Text>
      </Pressable>
      <LocationSheet
        visible={open}
        onClose={() => {
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * Where to browse from: the current location (asks for permission), a city from the fixed list
 * (searchable) or all of India.
 */
export function LocationSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, language } = useI18n();
  const { choice, chooseCity, chooseAllIndia, locateMe } = useBuyerLocation();
  const [query, setQuery] = useState('');
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<Exclude<LocateOutcome, 'ok'> | null>(null);
  const cities = filterCities(query);

  const close = () => {
    setQuery('');
    setProblem(null);
    onClose();
  };

  const locateCurrent = async () => {
    setProblem(null);
    setLocating(true);
    const outcome = await locateMe();
    setLocating(false);
    if (outcome === 'ok') close();
    else setProblem(outcome);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView className="flex-1 gap-3 bg-background px-6 py-4 dark:bg-background-dark">
        <View className="flex-row items-center justify-between">
          <Text
            accessibilityRole="header"
            className="text-2xl font-bold text-text dark:text-text-dark"
          >
            {t('browse.location.title')}
          </Text>
          <Button label={t('common.close')} variant="ghost" onPress={close} />
        </View>
        <Button
          label={locating ? t('browse.location.locating') : t('browse.location.use_current')}
          variant="secondary"
          loading={locating}
          onPress={() => {
            void locateCurrent();
          }}
        />
        {problem === null ? null : (
          <Notice
            tone="info"
            message={
              problem === 'denied' ? t('browse.location.denied') : t('browse.location.unavailable')
            }
          />
        )}
        <Button
          label={t('browse.location.all_india')}
          variant={choice?.kind === 'none' ? 'primary' : 'secondary'}
          onPress={() => {
            chooseAllIndia();
            close();
          }}
        />
        <Text className="text-base font-semibold text-text dark:text-text-dark">
          {t('browse.location.choose_city')}
        </Text>
        <TextField
          label={t('browse.location.search')}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
        />
        <FlatList
          data={cities}
          keyExtractor={(city) => city.slug}
          keyboardShouldPersistTaps="handled"
          accessibilityRole="radiogroup"
          accessibilityLabel={t('browse.location.choose_city')}
          renderItem={({ item }) => {
            const checked = choice?.kind === 'city' && choice.slug === item.slug;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                onPress={() => {
                  chooseCity(item.slug);
                  close();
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
                  {localized(item.name, language)}
                </Text>
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
