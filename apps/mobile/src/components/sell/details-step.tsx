import { ITEM_CONDITIONS, type ItemCondition } from '@bholtav/shared-types';
import {
  type AttributeDefinition,
  MAX_LISTING_DESCRIPTION_LENGTH,
  MAX_LISTING_TITLE_LENGTH,
  MAX_REASON_FOR_SELLING_LENGTH,
  type SellDraftValues,
} from '@bholtav/validation';
import { Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import type { SellEdits } from '@/lib/sell/wizard-state';
import { withDetail } from '@/lib/sell/wizard-state';
import { AttributeField } from './attribute-field';
import { SingleChoice } from './choice-group';
import { NumberField } from './number-field';

function Counter({ text, max }: { text: string | null; max: number }) {
  const { t } = useI18n();
  return (
    <Text
      accessibilityElementsHidden
      importantForAccessibility="no"
      className="-mt-1 self-end text-xs text-text-muted dark:text-text-muted-dark"
    >
      {t('sell.details.characters', { count: Array.from(text ?? '').length, max })}
    </Text>
  );
}

/**
 * Step 2: the common fields (title, description, condition, purchase year, reason for selling) and
 * the category's own fields, generated from its attribute schema.
 */
export function DetailsStep({
  values,
  fields,
  categoryName,
  onEdit,
  errorFor,
  onChangeCategory,
  readOnly,
}: {
  values: SellDraftValues;
  fields: readonly AttributeDefinition[];
  categoryName: string | null;
  onEdit: (edit: SellEdits) => void;
  /** Translated error of a field path (`title`, `details.ram`). */
  errorFor: (path: string) => string | undefined;
  onChangeCategory: () => void;
  readOnly: boolean;
}) {
  const { t, translateCode } = useI18n();
  const conditions = ITEM_CONDITIONS.map((condition: ItemCondition) => ({
    value: condition,
    label: translateCode(`listing.condition.${condition}`),
    hint: translateCode(`sell.details.condition_hint.${condition}`),
  }));

  return (
    <View className="gap-4">
      <Heading title={t('sell.details.title')} subtitle={t('sell.details.subtitle')} />
      {categoryName === null ? null : (
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-base text-text dark:text-text-dark">
            {t('sell.category.selected', { category: categoryName })}
          </Text>
          {readOnly ? null : (
            <Button label={t('sell.category.change')} variant="ghost" onPress={onChangeCategory} />
          )}
        </View>
      )}

      <TextField
        label={t('sell.details.title_label')}
        placeholder={t('sell.details.title_placeholder')}
        value={values.title ?? ''}
        onChangeText={(title) => {
          onEdit({ title });
        }}
        maxLength={MAX_LISTING_TITLE_LENGTH}
        hint={t('sell.details.title_hint')}
        error={errorFor('title')}
        editable={!readOnly}
      />
      <Counter text={values.title} max={MAX_LISTING_TITLE_LENGTH} />

      <TextField
        label={t('sell.details.description_label')}
        placeholder={t('sell.details.description_placeholder')}
        value={values.description ?? ''}
        onChangeText={(description) => {
          onEdit({ description });
        }}
        multiline
        numberOfLines={5}
        textAlignVertical="top"
        maxLength={MAX_LISTING_DESCRIPTION_LENGTH}
        hint={t('sell.details.description_hint')}
        error={errorFor('description')}
        editable={!readOnly}
      />
      <Counter text={values.description} max={MAX_LISTING_DESCRIPTION_LENGTH} />

      <SingleChoice
        label={t('sell.details.condition_label')}
        note={t('sell.details.required')}
        options={conditions}
        value={values.condition}
        onChange={(condition) => {
          onEdit({ condition });
        }}
        layout="column"
        error={errorFor('condition')}
        disabled={readOnly}
      />

      {fields.length === 0 ? null : (
        <View className="gap-4">
          <Text
            accessibilityRole="header"
            className="text-lg font-semibold text-text dark:text-text-dark"
          >
            {t('sell.details.category_fields_title', { category: categoryName ?? '' })}
          </Text>
          {fields.map((field) => (
            <AttributeField
              key={field.key}
              field={field}
              value={values.details[field.key]}
              onChange={(value) => {
                onEdit({ details: withDetail(values.details, field.key, value) });
              }}
              error={errorFor(`details.${field.key}`)}
              disabled={readOnly}
            />
          ))}
        </View>
      )}

      <NumberField
        label={`${t('sell.details.purchase_year_label')} · ${t('sell.details.optional')}`}
        placeholder={t('sell.details.purchase_year_placeholder')}
        value={values.purchaseYear}
        integer
        onChange={(year) => {
          onEdit({ purchaseYear: year ?? null });
        }}
        error={errorFor('purchaseYear')}
        invalidMessage={t('validation.listing.purchase_year_invalid')}
        editable={!readOnly}
      />

      <TextField
        label={`${t('sell.details.reason_label')} · ${t('sell.details.optional')}`}
        placeholder={t('sell.details.reason_placeholder')}
        value={values.reasonForSelling ?? ''}
        onChangeText={(reasonForSelling) => {
          onEdit({ reasonForSelling });
        }}
        maxLength={MAX_REASON_FOR_SELLING_LENGTH}
        error={errorFor('reasonForSelling')}
        editable={!readOnly}
      />
    </View>
  );
}
