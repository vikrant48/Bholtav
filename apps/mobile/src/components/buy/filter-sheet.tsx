import type {
  AttributeDefinition,
  CategoryTreeNode,
  ListingSearchFacets,
} from '@bholtav/api-client';
import { type ItemCondition, ITEM_CONDITIONS } from '@bholtav/shared-types';
import { POSTED_WITHIN, type PostedWithin, type SupportedLanguage } from '@bholtav/validation';
import { useState } from 'react';
import { Modal, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { type ChoiceOption, MultiChoice, SingleChoice } from '@/components/sell/choice-group';
import { NumberField } from '@/components/sell/number-field';
import { OptionPicker } from '@/components/sell/option-picker';
import { TextField } from '@/components/text-field';
import {
  attributeFilterOf,
  clearFilters,
  paiseToRupeesText,
  rupeesTextToPaise,
  type SearchState,
  withAttributeRange,
  withAttributeValues,
  withCategory,
} from '@/lib/buy/search-state';
import { useI18n } from '@/lib/i18n/i18n-context';
import { localized } from '@/lib/sell/format';
import { useCategoryDetail } from '@/lib/sell/queries';
import { useThemeColors } from '@/lib/theme';

/** Distance choices (km). */
export const RADIUS_OPTIONS_KM = [5, 10, 25, 50, 100] as const;

const ALL = '__all__';
const ANY = '__any__';

/** The category tree as picker options ("Mobiles", "Mobiles › Mobile phones"), by slug. */
function categoryOptions(
  tree: readonly CategoryTreeNode[],
  language: SupportedLanguage,
  allLabel: string,
): ChoiceOption<string>[] {
  const options: ChoiceOption<string>[] = [{ value: ALL, label: allLabel }];
  for (const node of tree) {
    const parent = localized(node.name, language);
    options.push({ value: node.slug, label: parent });
    for (const child of node.children) {
      options.push({ value: child.slug, label: `${parent} › ${localized(child.name, language)}` });
    }
  }
  return options;
}

/** The slug of a category given by slug or ID. */
function categorySlugOf(tree: readonly CategoryTreeNode[], ref: string | undefined): string | null {
  if (ref === undefined) return null;
  for (const node of tree) {
    if (node.slug === ref || node.id === ref) return node.slug;
    const child = node.children.find((item) => item.slug === ref || item.id === ref);
    if (child !== undefined) return child.slug;
  }
  return ref;
}

function withCount(label: string, count: number | undefined): string {
  return count === undefined ? label : `${label} (${String(count)})`;
}

/** One filterable category field: chips for choices, yes/no, or a min–max range. */
function AttributeFilterField({
  field,
  state,
  facets,
  onChange,
  invalid,
}: {
  field: AttributeDefinition;
  state: SearchState;
  facets: ListingSearchFacets['attributes'] | null;
  onChange: (next: SearchState) => void;
  invalid: boolean;
}) {
  const { t, language } = useI18n();
  const label = localized(field.label, language);
  const current = attributeFilterOf(state.attributes, field.key);
  const facet = facets?.find((item) => item.key === field.key);
  const counts = new Map(
    facet?.kind === 'choice' ? facet.values.map((value) => [value.value, value.count]) : [],
  );
  const setValues = (values: readonly string[]) => {
    onChange({ ...state, attributes: withAttributeValues(state.attributes, field.key, values) });
  };

  switch (field.type) {
    case 'select':
    case 'multiselect':
      return (
        <MultiChoice
          label={label}
          options={field.options.map((option) => ({
            value: option.value,
            label: withCount(localized(option.label, language), counts.get(option.value)),
          }))}
          value={current?.values ?? []}
          onChange={setValues}
        />
      );
    case 'boolean': {
      const value = current?.values?.[0];
      return (
        <SingleChoice
          label={label}
          allowClear
          options={[
            { value: 'true', label: withCount(t('common.yes'), counts.get('true')) },
            { value: 'false', label: withCount(t('common.no'), counts.get('false')) },
          ]}
          value={value === 'true' || value === 'false' ? value : null}
          onChange={(next) => {
            setValues(next === null ? [] : [next]);
          }}
        />
      );
    }
    case 'number':
    case 'integer':
    case 'year': {
      const unit =
        field.type === 'year' || field.unit === undefined
          ? ''
          : ` (${localized(field.unit, language)})`;
      const setRange = (min: number | undefined, max: number | undefined) => {
        onChange({
          ...state,
          attributes: withAttributeRange(state.attributes, field.key, min, max),
        });
      };
      return (
        <View className="gap-2">
          <Text className="text-sm font-medium text-text dark:text-text-dark">
            {label}
            {unit}
          </Text>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <NumberField
                label={`${label} · ${t('search.filters.min')}`}
                placeholder={t('search.filters.min')}
                value={current?.min}
                integer={field.type !== 'number'}
                invalidMessage={t('validation.attribute.invalid')}
                onChange={(min) => {
                  setRange(min, current?.max);
                }}
              />
            </View>
            <View className="flex-1">
              <NumberField
                label={`${label} · ${t('search.filters.max')}`}
                placeholder={t('search.filters.max')}
                value={current?.max}
                integer={field.type !== 'number'}
                invalidMessage={t('validation.attribute.invalid')}
                onChange={(max) => {
                  setRange(current?.min, max);
                }}
              />
            </View>
          </View>
          {invalid ? (
            <Text
              accessibilityLiveRegion="polite"
              className="text-sm text-danger dark:text-danger-dark"
            >
              {t('search.filters.range_invalid')}
            </Text>
          ) : null}
        </View>
      );
    }
    case 'text':
      return null;
  }
}

/** Range fields whose minimum is above their maximum. */
function invalidRanges(state: SearchState): Set<string> {
  return new Set(
    state.attributes
      .filter(
        (filter) => filter.min !== undefined && filter.max !== undefined && filter.min > filter.max,
      )
      .map((filter) => filter.key),
  );
}

function FilterForm({
  initial,
  categoryTree,
  lockedCategory,
  hasLocation,
  facets,
  onApply,
  onClose,
}: {
  initial: SearchState;
  categoryTree: readonly CategoryTreeNode[];
  lockedCategory: boolean;
  hasLocation: boolean;
  facets: ListingSearchFacets | null;
  onApply: (next: SearchState) => void;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const colors = useThemeColors();
  const [draft, setDraft] = useState(initial);
  const [priceMinText, setPriceMinText] = useState(paiseToRupeesText(initial.priceMin));
  const [priceMaxText, setPriceMaxText] = useState(paiseToRupeesText(initial.priceMax));
  const [priceError, setPriceError] = useState(false);
  const [rangeErrors, setRangeErrors] = useState<ReadonlySet<string>>(new Set());
  const category = useCategoryDetail(draft.category ?? null);
  // Text fields are never filterable.
  const fields = (category.data?.attributes ?? []).filter((field) => field.filterable);
  // Counts belong to the search on screen: only shown while the category is the same.
  const fieldFacets = draft.category === initial.category ? (facets?.attributes ?? null) : null;
  const conditionCounts = new Map(facets?.conditions.map((item) => [item.value, item.count]));
  const radiusOptions = [...RADIUS_OPTIONS_KM] as number[];
  if (draft.radiusKm !== undefined && !radiusOptions.includes(draft.radiusKm)) {
    radiusOptions.push(draft.radiusKm);
    radiusOptions.sort((a, b) => a - b);
  }

  const apply = () => {
    const priceMin = rupeesTextToPaise(priceMinText);
    const priceMax = rupeesTextToPaise(priceMaxText);
    const badPrice =
      priceMin === null ||
      priceMax === null ||
      (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax);
    const badRanges = invalidRanges(draft);
    setPriceError(badPrice);
    setRangeErrors(badRanges);
    if (badPrice || badRanges.size > 0) return;
    onApply({ ...draft, priceMin, priceMax });
  };

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-background-dark">
      <View className="flex-row items-center justify-between px-6 py-2">
        <Text
          accessibilityRole="header"
          className="text-2xl font-bold text-text dark:text-text-dark"
        >
          {t('search.filters.title')}
        </Text>
        <Button label={t('common.close')} variant="ghost" onPress={onClose} />
      </View>
      <ScrollView contentContainerClassName="gap-6 px-6 pb-6" keyboardShouldPersistTaps="handled">
        {lockedCategory ? null : (
          <OptionPicker
            label={t('search.filters.category')}
            options={categoryOptions(categoryTree, language, t('search.filters.all_categories'))}
            value={categorySlugOf(categoryTree, draft.category) ?? ALL}
            onChange={(slug) => {
              setDraft(withCategory(draft, slug === null || slug === ALL ? undefined : slug));
            }}
          />
        )}

        <View className="gap-2">
          <Text className="text-sm font-medium text-text dark:text-text-dark">
            {t('search.filters.price')}
          </Text>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <TextField
                label={t('search.filters.min')}
                value={priceMinText}
                onChangeText={setPriceMinText}
                keyboardType="number-pad"
                inputMode="numeric"
                prefix="₹"
              />
            </View>
            <View className="flex-1">
              <TextField
                label={t('search.filters.max')}
                value={priceMaxText}
                onChangeText={setPriceMaxText}
                keyboardType="number-pad"
                inputMode="numeric"
                prefix="₹"
              />
            </View>
          </View>
          {priceError ? (
            <Text
              accessibilityLiveRegion="polite"
              className="text-sm text-danger dark:text-danger-dark"
            >
              {t('search.filters.price_invalid')}
            </Text>
          ) : null}
        </View>

        <SingleChoice
          label={t('search.filters.distance')}
          note={hasLocation ? undefined : t('search.filters.distance_needs_location')}
          disabled={!hasLocation}
          options={[
            { value: ANY, label: t('search.filters.distance_any') },
            ...radiusOptions.map((km) => ({
              value: String(km),
              label: t('search.filters.distance_km', { km }),
            })),
          ]}
          value={draft.radiusKm === undefined ? ANY : String(draft.radiusKm)}
          onChange={(value) => {
            setDraft({
              ...draft,
              radiusKm: value === null || value === ANY ? undefined : Number(value),
            });
          }}
        />

        <MultiChoice<ItemCondition>
          label={t('search.filters.condition')}
          options={ITEM_CONDITIONS.map((condition) => ({
            value: condition,
            label: withCount(t(`listing.condition.${condition}`), conditionCounts.get(condition)),
          }))}
          value={draft.conditions}
          onChange={(conditions) => {
            setDraft({ ...draft, conditions });
          }}
        />

        <SingleChoice<PostedWithin | typeof ANY>
          label={t('search.filters.posted')}
          options={[
            { value: ANY, label: t('search.filters.posted.any') },
            ...POSTED_WITHIN.map((value) => ({
              value,
              label: t(`search.filters.posted.${value}`),
            })),
          ]}
          value={draft.postedWithin ?? ANY}
          onChange={(value) => {
            setDraft({
              ...draft,
              postedWithin: value === null || value === ANY ? undefined : value,
            });
          }}
        />

        <View className="min-h-12 flex-row items-center justify-between gap-3">
          <Text className="flex-1 text-base text-text dark:text-text-dark">
            {t('search.filters.verified')}
          </Text>
          <Switch
            accessibilityLabel={t('search.filters.verified')}
            value={draft.verifiedOnly}
            trackColor={{ true: colors.primary, false: colors.border }}
            onValueChange={(verifiedOnly) => {
              setDraft({ ...draft, verifiedOnly });
            }}
          />
        </View>

        {fields.length === 0 ? null : (
          <View className="gap-4" testID="category-fields">
            <Text
              accessibilityRole="header"
              className="text-lg font-bold text-text dark:text-text-dark"
            >
              {t('search.filters.category_fields')}
            </Text>
            {fields.map((field) => (
              <AttributeFilterField
                key={field.key}
                field={field}
                state={draft}
                facets={fieldFacets}
                invalid={rangeErrors.has(field.key)}
                onChange={setDraft}
              />
            ))}
          </View>
        )}
      </ScrollView>
      <View className="flex-row gap-3 border-t border-border px-6 py-3 dark:border-border-dark">
        <View className="flex-1">
          <Button
            label={t('search.filters.clear')}
            variant="secondary"
            onPress={() => {
              setDraft(clearFilters(draft, lockedCategory));
              setPriceMinText('');
              setPriceMaxText('');
              setPriceError(false);
              setRangeErrors(new Set());
            }}
          />
        </View>
        <View className="flex-1">
          <Button label={t('search.filters.apply')} onPress={apply} />
        </View>
      </View>
    </SafeAreaView>
  );
}

/**
 * Search filters: category, price (typed in rupees, sent in paise), distance (needs a location),
 * condition, posted within, verified sellers and the chosen category's own filterable fields.
 * Changes apply when "Show results" is pressed.
 */
export function FilterSheet({
  visible,
  state,
  categoryTree,
  lockedCategory,
  hasLocation,
  facets,
  onApply,
  onClose,
}: {
  visible: boolean;
  state: SearchState;
  categoryTree: readonly CategoryTreeNode[];
  /** Category browse: the category cannot be changed here. */
  lockedCategory: boolean;
  hasLocation: boolean;
  /** Counts from the first page of the current results. */
  facets: ListingSearchFacets | null;
  onApply: (next: SearchState) => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible ? (
        <FilterForm
          initial={state}
          categoryTree={categoryTree}
          lockedCategory={lockedCategory}
          hasLocation={hasLocation}
          facets={facets}
          onApply={onApply}
          onClose={onClose}
        />
      ) : null}
    </Modal>
  );
}
