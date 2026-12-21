'use client';

import type { AttributeDefinition, Client } from '@bholtav/api-client';
import {
  POSTED_WITHIN,
  type AttributeFilter,
  type CategoryTreeNode,
  type ListingSearchFacets,
  type PostedWithin,
} from '@bholtav/validation';
import { useId, useState, type SubmitEvent, type ReactNode } from 'react';
import { Button } from '@/components/Button';
import { findCategoryByRef } from '@/lib/browse/categories';
import { formatCount, localizedText } from '@/lib/browse/format';
import type { BuyerLocation } from '@/lib/browse/location';
import { defaultSort, type LockedSearch, type SearchState } from '@/lib/browse/search-url';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { parseRupeesInput, rupeesText } from '@/lib/sell/format';
import { useCategoryFields } from '@/lib/sell/use-categories';
import styles from './Browse.module.css';

type ItemCondition = SearchState['conditions'][number];

const CONDITIONS: readonly ItemCondition[] = ['new', 'like_new', 'good', 'fair', 'needs_repair'];
/** Choices of the distance filter (km). */
export const DISTANCE_CHOICES_KM = [2, 5, 10, 25, 50, 100, 200] as const;

interface AttributeDraft {
  readonly values: readonly string[];
  readonly min: string;
  readonly max: string;
}

/** The form's values (texts as typed; converted when the filters are applied). */
interface Draft {
  /** Category slug (or the ref from the URL when unknown); '' = all categories. */
  readonly category: string;
  readonly priceMin: string;
  readonly priceMax: string;
  readonly radiusKm: string;
  readonly conditions: readonly ItemCondition[];
  readonly postedWithin: PostedWithin | '';
  readonly verifiedOnly: boolean;
  readonly attributes: Readonly<Record<string, AttributeDraft>>;
}

const EMPTY_ATTRIBUTE: AttributeDraft = { values: [], min: '', max: '' };

function categorySlug(tree: readonly CategoryTreeNode[], ref: string | undefined): string {
  if (ref === undefined) return '';
  return findCategoryByRef(tree, ref)?.category.slug ?? ref;
}

function draftOf(state: SearchState, tree: readonly CategoryTreeNode[]): Draft {
  const attributes: Record<string, AttributeDraft> = {};
  for (const filter of state.attributes) {
    attributes[filter.key] = {
      values: filter.values ?? [],
      min: filter.min === undefined ? '' : String(filter.min),
      max: filter.max === undefined ? '' : String(filter.max),
    };
  }
  return {
    category: categorySlug(tree, state.category),
    priceMin: rupeesText(state.priceMin ?? null),
    priceMax: rupeesText(state.priceMax ?? null),
    radiusKm: state.radiusKm === undefined ? '' : String(state.radiusKm),
    conditions: state.conditions,
    postedWithin: state.postedWithin ?? '',
    verifiedOnly: state.verifiedOnly,
    attributes,
  };
}

function isRangeField(field: AttributeDefinition): boolean {
  return field.type === 'number' || field.type === 'integer' || field.type === 'year';
}

/** Category fields buyers can filter by (free text is searched, not filtered). */
export function filterableFields(
  fields: readonly AttributeDefinition[] | null,
): AttributeDefinition[] {
  // Free-text fields are never filterable (their schema fixes filterable: false).
  return (fields ?? []).filter((field) => field.filterable);
}

function parseNumber(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : 'invalid';
}

type ApplyResult = { ok: true; state: SearchState } | { ok: false; errors: Record<string, string> };

function applyDraft(
  draft: Draft,
  state: SearchState,
  locked: LockedSearch,
  fields: readonly AttributeDefinition[],
  buyerLocation: BuyerLocation | null,
): ApplyResult {
  const errors: Record<string, string> = {};
  const min = parseRupeesInput(draft.priceMin);
  const max = parseRupeesInput(draft.priceMax);
  if (!min.ok) errors.price = min.key;
  else if (!max.ok) errors.price = max.key;
  else if (min.paise !== null && max.paise !== null && min.paise > max.paise) {
    errors.price = 'validation.search.price_range_invalid';
  }

  const attributes: AttributeFilter[] = [];
  if (draft.category !== '') {
    for (const field of fields) {
      const value = draft.attributes[field.key];
      if (value === undefined) continue;
      if (isRangeField(field)) {
        const low = parseNumber(value.min);
        const high = parseNumber(value.max);
        if (
          low === 'invalid' ||
          high === 'invalid' ||
          (low !== null && high !== null && low > high)
        ) {
          errors[`attr.${field.key}`] = 'validation.search.attribute_filter_invalid';
          continue;
        }
        if (low !== null || high !== null) {
          attributes.push({
            key: field.key,
            ...(low === null ? {} : { min: low }),
            ...(high === null ? {} : { max: high }),
          });
        }
      } else if (value.values.length > 0) {
        attributes.push({ key: field.key, values: value.values });
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const radiusKm = locked.location
    ? state.radiusKm
    : draft.radiusKm === ''
      ? undefined
      : Number(draft.radiusKm);
  const available =
    state.location ??
    (buyerLocation === null ? undefined : { lat: buyerLocation.lat, lng: buyerLocation.lng });
  const location = locked.location
    ? state.location
    : radiusKm !== undefined || state.sort === 'nearest'
      ? available
      : undefined;
  const sort =
    state.sort === 'nearest' && location === undefined ? defaultSort(state.q) : state.sort;

  return {
    ok: true,
    state: {
      ...state,
      category: locked.category
        ? state.category
        : draft.category === ''
          ? undefined
          : draft.category,
      priceMin: min.ok ? (min.paise ?? undefined) : undefined,
      priceMax: max.ok ? (max.paise ?? undefined) : undefined,
      location,
      radiusKm: location === undefined ? undefined : radiusKm,
      conditions: [...draft.conditions],
      postedWithin: draft.postedWithin === '' ? undefined : draft.postedWithin,
      verifiedOnly: draft.verifiedOnly,
      attributes: sortByKey(attributes),
      sort,
    },
  };
}

function sortByKey(filters: AttributeFilter[]): AttributeFilter[] {
  return [...filters].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The search with every filter the page does not fix removed. */
export function clearedState(state: SearchState, locked: LockedSearch): SearchState {
  return {
    ...state,
    category: locked.category ? state.category : undefined,
    priceMin: undefined,
    priceMax: undefined,
    location: locked.location ? state.location : undefined,
    radiusKm: locked.location ? state.radiusKm : undefined,
    conditions: [],
    postedWithin: undefined,
    verifiedOnly: false,
    attributes: [],
    sort: state.sort === 'nearest' && !locked.location ? defaultSort(state.q) : state.sort,
  };
}

export interface FilterPanelProps {
  /** The applied search. */
  state: SearchState;
  categories: readonly CategoryTreeNode[];
  /** Parts fixed by the page (category page, city page): not shown. */
  locked: LockedSearch;
  /** Counts of the applied search's first page. */
  facets: ListingSearchFacets | null;
  buyerLocation: BuyerLocation | null;
  client: Client;
  onApply: (next: SearchState) => void;
  /** Show the "Filters" heading (the dialog has its own). */
  showTitle?: boolean;
}

/**
 * Filters: category, price (rupees in the form, paise in the search), distance, condition,
 * posted within, verified sellers and the chosen category's own filterable fields, with counts
 * from the results where the API gives them. Applied together with "Show results".
 */
export function FilterPanel({
  state,
  categories,
  locked,
  facets,
  buyerLocation,
  client,
  onApply,
  showTitle = true,
}: FilterPanelProps) {
  const { t, translateCode, language } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftOf(state, categories));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { fields } = useCategoryFields(client, draft.category === '' ? null : draft.category);
  const filterable = filterableFields(fields);

  const appliedCategory = categorySlug(categories, state.category);
  // Counts belong to the applied search: only shown while the form shows the same category.
  const counts = facets !== null && draft.category === appliedCategory ? facets : null;
  const categoryCounts = new Map(facets?.categories.map((entry) => [entry.id, entry.count]));
  const hasLocation = state.location !== undefined || buyerLocation !== null;

  const withCount = (label: string, count: number | undefined): string =>
    count === undefined
      ? label
      : t('search.filters.with_count', { label, count: formatCount(count, language) });

  const update = (changes: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...changes }));
  };

  const updateAttribute = (key: string, changes: Partial<AttributeDraft>) => {
    setDraft((current) => ({
      ...current,
      attributes: {
        ...current.attributes,
        [key]: { ...(current.attributes[key] ?? EMPTY_ATTRIBUTE), ...changes },
      },
    }));
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = applyDraft(draft, state, locked, filterable, buyerLocation);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onApply(result.state);
  };

  const onClear = () => {
    const cleared = clearedState(state, locked);
    setDraft(draftOf(cleared, categories));
    setErrors({});
    onApply(cleared);
  };

  const group = (legend: string, children: ReactNode, key?: string) => (
    <fieldset className={styles.group} key={key}>
      <legend className={styles.legend}>{legend}</legend>
      {children}
    </fieldset>
  );

  const choiceCounts = (key: string): Map<string, number> | null => {
    const facet = counts?.attributes.find((entry) => entry.key === key);
    return facet?.kind === 'choice'
      ? new Map(facet.values.map((entry) => [entry.value, entry.count]))
      : null;
  };

  const renderField = (field: AttributeDefinition) => {
    const value = draft.attributes[field.key] ?? EMPTY_ATTRIBUTE;
    const label = localizedText(field.label, language);
    const error = errors[`attr.${field.key}`];
    switch (field.type) {
      case 'select':
      case 'multiselect': {
        const optionCounts = choiceCounts(field.key);
        return group(
          label,
          <div className={styles.checks}>
            {field.options.map((option) => (
              <label key={option.value} className={styles.check}>
                <input
                  type="checkbox"
                  checked={value.values.includes(option.value)}
                  onChange={(event) => {
                    updateAttribute(field.key, {
                      values: event.target.checked
                        ? [...value.values, option.value]
                        : value.values.filter((item) => item !== option.value),
                    });
                  }}
                />
                <span>
                  {withCount(
                    localizedText(option.label, language),
                    optionCounts?.get(option.value),
                  )}
                </span>
              </label>
            ))}
          </div>,
          field.key,
        );
      }
      case 'boolean': {
        const chosen = value.values[0] ?? '';
        const options: { value: string; label: string }[] = [
          { value: '', label: t('search.filters.any') },
          { value: 'true', label: t('common.yes') },
          { value: 'false', label: t('common.no') },
        ];
        const optionCounts = choiceCounts(field.key);
        return group(
          label,
          <div className={styles.checks}>
            {options.map((option) => (
              <label key={option.value} className={styles.check}>
                <input
                  type="radio"
                  name={`${id}-${field.key}`}
                  checked={chosen === option.value}
                  onChange={() => {
                    updateAttribute(field.key, {
                      values: option.value === '' ? [] : [option.value],
                    });
                  }}
                />
                <span>
                  {option.value === ''
                    ? option.label
                    : withCount(option.label, optionCounts?.get(option.value))}
                </span>
              </label>
            ))}
          </div>,
          field.key,
        );
      }
      case 'number':
      case 'integer':
      case 'year': {
        const facet = counts?.attributes.find((entry) => entry.key === field.key);
        const range = facet?.kind === 'range' ? facet : null;
        return group(
          label,
          <>
            <div className={styles.rangeRow}>
              <label className={styles.group}>
                <span className={styles.label}>{t('search.filters.min')}</span>
                <input
                  className={styles.input}
                  inputMode="decimal"
                  value={value.min}
                  placeholder={range === null || range.min === null ? undefined : String(range.min)}
                  aria-invalid={error === undefined ? undefined : true}
                  onChange={(event) => {
                    updateAttribute(field.key, { min: event.target.value });
                  }}
                />
              </label>
              <label className={styles.group}>
                <span className={styles.label}>{t('search.filters.max')}</span>
                <input
                  className={styles.input}
                  inputMode="decimal"
                  value={value.max}
                  placeholder={range === null || range.max === null ? undefined : String(range.max)}
                  aria-invalid={error === undefined ? undefined : true}
                  onChange={(event) => {
                    updateAttribute(field.key, { max: event.target.value });
                  }}
                />
              </label>
            </div>
            {error === undefined ? null : (
              <p className={styles.fieldError} role="alert">
                {translateCode(error)}
              </p>
            )}
          </>,
          field.key,
        );
      }
      case 'text':
        return null;
    }
  };

  const conditionCounts = new Map(counts?.conditions.map((entry) => [entry.value, entry.count]));
  const postedCounts = new Map(counts?.postedWithin.map((entry) => [entry.value, entry.count]));

  return (
    <form
      className={styles.filters}
      onSubmit={onSubmit}
      aria-label={t('search.filters.title')}
      noValidate
    >
      {showTitle ? (
        <div className={styles.filterHeader}>
          <h2 className={styles.filterTitle}>{t('search.filters.title')}</h2>
        </div>
      ) : null}

      {locked.category ? null : (
        <div className={styles.group}>
          <label className={styles.label} htmlFor={`${id}-category`}>
            {t('search.filters.category')}
          </label>
          <select
            id={`${id}-category`}
            className={styles.select}
            value={draft.category}
            onChange={(event) => {
              // Field filters belong to one category: a new category starts without them.
              update({ category: event.target.value, attributes: {} });
            }}
          >
            <option value="">{t('search.filters.all_categories')}</option>
            {categories.map((top) => (
              <optgroup key={top.id} label={localizedText(top.name, language)}>
                <option value={top.slug}>
                  {withCount(
                    t('search.filters.category_all_in', {
                      category: localizedText(top.name, language),
                    }),
                    categoryCounts.get(top.id),
                  )}
                </option>
                {top.children.map((child) => (
                  <option key={child.id} value={child.slug}>
                    {withCount(localizedText(child.name, language), categoryCounts.get(child.id))}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      {group(
        t('search.filters.price'),
        <>
          <div className={styles.rangeRow}>
            <label className={styles.group}>
              <span className={styles.label}>{t('search.filters.min')}</span>
              <input
                className={styles.input}
                inputMode="numeric"
                value={draft.priceMin}
                placeholder={
                  counts === null || counts.price === null
                    ? undefined
                    : rupeesText(counts.price.min - (counts.price.min % 100))
                }
                aria-invalid={errors.price === undefined ? undefined : true}
                onChange={(event) => {
                  update({ priceMin: event.target.value });
                }}
              />
            </label>
            <label className={styles.group}>
              <span className={styles.label}>{t('search.filters.max')}</span>
              <input
                className={styles.input}
                inputMode="numeric"
                value={draft.priceMax}
                placeholder={
                  counts === null || counts.price === null
                    ? undefined
                    : rupeesText(counts.price.max - (counts.price.max % 100))
                }
                aria-invalid={errors.price === undefined ? undefined : true}
                onChange={(event) => {
                  update({ priceMax: event.target.value });
                }}
              />
            </label>
          </div>
          {errors.price === undefined ? null : (
            <p className={styles.fieldError} role="alert">
              {translateCode(errors.price)}
            </p>
          )}
        </>,
      )}

      {locked.location ? null : (
        <div className={styles.group}>
          <label className={styles.label} htmlFor={`${id}-distance`}>
            {t('search.filters.distance')}
          </label>
          <select
            id={`${id}-distance`}
            className={styles.select}
            value={hasLocation ? draft.radiusKm : ''}
            disabled={!hasLocation}
            aria-describedby={hasLocation ? undefined : `${id}-distance-hint`}
            onChange={(event) => {
              update({ radiusKm: event.target.value });
            }}
          >
            <option value="">{t('search.filters.distance_any')}</option>
            {DISTANCE_CHOICES_KM.map((km) => (
              <option key={km} value={String(km)}>
                {t('search.filters.distance_km', { km })}
              </option>
            ))}
          </select>
          {hasLocation ? null : (
            <p id={`${id}-distance-hint`} className={styles.small}>
              {t('search.filters.distance_needs_location')}
            </p>
          )}
        </div>
      )}

      {group(
        t('search.filters.condition'),
        <div className={styles.checks}>
          {CONDITIONS.map((condition) => (
            <label key={condition} className={styles.check}>
              <input
                type="checkbox"
                checked={draft.conditions.includes(condition)}
                onChange={(event) => {
                  update({
                    conditions: event.target.checked
                      ? [...draft.conditions, condition]
                      : draft.conditions.filter((item) => item !== condition),
                  });
                }}
              />
              <span>
                {withCount(t(`listing.condition.${condition}`), conditionCounts.get(condition))}
              </span>
            </label>
          ))}
        </div>,
      )}

      {group(
        t('search.filters.posted'),
        <div className={styles.checks}>
          {(['', ...POSTED_WITHIN] as const).map((value) => (
            <label key={value === '' ? 'any' : value} className={styles.check}>
              <input
                type="radio"
                name={`${id}-posted`}
                checked={draft.postedWithin === value}
                onChange={() => {
                  update({ postedWithin: value });
                }}
              />
              <span>
                {value === ''
                  ? t('search.filters.posted.any')
                  : withCount(t(`search.filters.posted.${value}`), postedCounts.get(value))}
              </span>
            </label>
          ))}
        </div>,
      )}

      <label className={styles.check}>
        <input
          type="checkbox"
          checked={draft.verifiedOnly}
          onChange={(event) => {
            update({ verifiedOnly: event.target.checked });
          }}
        />
        <span>{withCount(t('search.filters.verified'), counts?.verified.count)}</span>
      </label>

      {filterable.length === 0 ? null : (
        <section className={styles.filters} aria-labelledby={`${id}-fields`}>
          <h3 id={`${id}-fields`} className={styles.filterTitle}>
            {t('search.filters.category_fields')}
          </h3>
          {filterable.map(renderField)}
        </section>
      )}

      <div className={styles.filterActions}>
        <Button variant="secondary" onClick={onClear}>
          {t('search.filters.clear')}
        </Button>
        <Button type="submit">{t('search.filters.apply')}</Button>
      </div>
    </form>
  );
}
