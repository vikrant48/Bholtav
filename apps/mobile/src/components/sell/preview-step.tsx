import type { Media } from '@bholtav/api-client';
import type { AttributeDefinition, SellDraftValues, SellStep } from '@bholtav/validation';
import { Image, ScrollView, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatDetailValue, formatPrice, localized } from '@/lib/sell/format';
import { type PhotoItem, photoPreviewUri } from '@/lib/sell/photo-items';
import { type FieldIssue, issuesByStep } from '@/lib/sell/wizard-state';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4 border-b border-border py-2 dark:border-border-dark">
      <Text className="text-base text-text-muted dark:text-text-muted-dark">{label}</Text>
      <Text className="flex-1 text-right text-base text-text dark:text-text-dark">{value}</Text>
    </View>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <Text
      accessibilityRole="header"
      className="text-lg font-semibold text-text dark:text-text-dark"
    >
      {title}
    </Text>
  );
}

/**
 * Step 7: the listing as buyers will see it, what is still missing (with links to the steps) and
 * the Publish button.
 */
export function PreviewStep({
  values,
  fields,
  categoryName,
  photos,
  video,
  issues,
  onFix,
  publish,
}: {
  values: SellDraftValues;
  fields: readonly AttributeDefinition[];
  categoryName: string | null;
  photos: readonly PhotoItem[];
  video: Media | null;
  /** Everything that blocks publishing (local checks and the API's answer). */
  issues: readonly FieldIssue[];
  onFix: (step: SellStep) => void;
  /** Absent in edit mode (published listings are saved, not published). */
  publish?: {
    label: string;
    onPress: () => void;
    loading: boolean;
    error: string | null;
  };
}) {
  const { t, translateCode, language } = useI18n();
  const byStep = issuesByStep(issues);
  const shownPhotos = photos.filter((item) => photoPreviewUri(item) !== null);
  const yesNo = { yes: t('sell.details.yes'), no: t('sell.details.no') };
  const filledFields = fields.filter((field) => values.details[field.key] !== undefined);

  return (
    <View className="gap-4">
      <Heading title={t('sell.preview.title')} subtitle={t('sell.preview.subtitle')} />

      {shownPhotos.length === 0 ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2"
        >
          {shownPhotos.map((item, index) => (
            <Image
              key={item.key}
              source={{ uri: photoPreviewUri(item) ?? '' }}
              accessibilityLabel={t('sell.photos.photo_label', { index: index + 1 })}
              accessibilityIgnoresInvertColors
              className="h-48 w-64 rounded-lg bg-border dark:bg-border-dark"
              resizeMode="cover"
            />
          ))}
        </ScrollView>
      )}

      <View className="gap-1">
        <Text className="text-2xl font-bold text-text dark:text-text-dark">
          {values.title?.trim() ?? ''}
        </Text>
        {values.pricePaise === null ? null : (
          <Text className="text-2xl font-semibold text-primary dark:text-primary-dark">
            {formatPrice(values.pricePaise, language)}
          </Text>
        )}
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {values.openToOffers
            ? t('sell.preview.open_to_offers')
            : t('sell.preview.asking_price_only')}
        </Text>
        {values.minPricePaise === null ? null : (
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('sell.preview.min_price', { price: formatPrice(values.minPricePaise, language) })}
          </Text>
        )}
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {values.locality === null || values.locality.trim() === ''
            ? t('sell.preview.approx_area_unknown')
            : t('sell.preview.approx_area', { locality: values.locality.trim() })}
        </Text>
      </View>

      {video === null || video.video === null ? null : (
        <View className="gap-2">
          <SectionTitle title={t('sell.preview.video')} />
          <Image
            source={{ uri: video.video.thumbnailUrl }}
            accessibilityLabel={t('sell.video.thumbnail')}
            accessibilityIgnoresInvertColors
            className="w-full rounded-lg bg-border dark:bg-border-dark"
            style={{ aspectRatio: 16 / 9 }}
            resizeMode="cover"
          />
        </View>
      )}

      <View>
        <SectionTitle title={t('sell.preview.details')} />
        {categoryName === null ? null : (
          <Row label={t('sell.step.category')} value={categoryName} />
        )}
        {values.condition === null ? null : (
          <Row
            label={t('sell.preview.condition')}
            value={translateCode(`listing.condition.${values.condition}`)}
          />
        )}
        {filledFields.map((field) => {
          const value = values.details[field.key];
          return value === undefined ? null : (
            <Row
              key={field.key}
              label={localized(field.label, language)}
              value={formatDetailValue(field, value, language, yesNo)}
            />
          );
        })}
        {values.purchaseYear === null ? null : (
          <Row label={t('sell.preview.purchase_year')} value={String(values.purchaseYear)} />
        )}
        {values.reasonForSelling === null || values.reasonForSelling.trim() === '' ? null : (
          <Row label={t('sell.preview.reason')} value={values.reasonForSelling.trim()} />
        )}
      </View>

      {values.description === null || values.description.trim() === '' ? null : (
        <View className="gap-1">
          <SectionTitle title={t('sell.preview.description')} />
          <Text className="text-base text-text dark:text-text-dark">
            {values.description.trim()}
          </Text>
        </View>
      )}

      {byStep.size === 0 ? null : (
        <View
          accessibilityRole="alert"
          className="gap-3 rounded-lg border border-danger p-4 dark:border-danger-dark"
        >
          <SectionTitle title={t('sell.preview.missing_title')} />
          {[...byStep.entries()].map(([step, stepIssues]) => (
            <View key={step} className="gap-1">
              {[...new Set(stepIssues.map((issue) => issue.message))].map((message) => (
                <Text key={message} className="text-base text-danger dark:text-danger-dark">
                  • {translateCode(message)}
                </Text>
              ))}
              <Button
                label={t('sell.preview.fix', { step: translateCode(`sell.step.${step}`) })}
                variant="secondary"
                onPress={() => {
                  onFix(step);
                }}
              />
            </View>
          ))}
        </View>
      )}

      {publish === undefined ? null : (
        <View className="gap-2">
          {publish.error === null ? null : <Notice message={publish.error} />}
          <Text className="text-sm text-text-muted dark:text-text-muted-dark">
            {t('sell.publish.terms')}
          </Text>
          <Button
            label={publish.loading ? t('sell.publish.publishing') : publish.label}
            loading={publish.loading}
            disabled={byStep.size > 0}
            onPress={publish.onPress}
          />
        </View>
      )}
    </View>
  );
}
