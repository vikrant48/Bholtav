import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { useI18n } from '@/lib/i18n/i18n-context';
import { formatDate } from '@/lib/sell/format';
import { useLatestDrafts } from '@/lib/sell/queries';

/** Sell tab: start a new listing, continue one of the latest drafts, or open "My listings". */
export function SellEntryScreen({
  onStart,
  onOpenDraft,
  onMyListings,
}: {
  onStart: () => void;
  onOpenDraft: (listingId: string) => void;
  onMyListings: () => void;
}) {
  const { t, language } = useI18n();
  const drafts = useLatestDrafts();

  return (
    <Screen>
      <Heading title={t('sell.entry.title')} subtitle={t('sell.entry.subtitle')} />
      <Button label={t('sell.entry.start')} onPress={onStart} />

      <View className="gap-2">
        <Text
          accessibilityRole="header"
          className="text-lg font-semibold text-text dark:text-text-dark"
        >
          {t('sell.entry.drafts_title')}
        </Text>
        {drafts.isPending ? <ActivityIndicator accessibilityLabel={t('common.loading')} /> : null}
        {drafts.isError ? (
          <View className="gap-2">
            <Notice message={t('myListings.load_failed')} />
            <Button
              label={t('common.retry')}
              variant="secondary"
              onPress={() => {
                void drafts.refetch();
              }}
            />
          </View>
        ) : null}
        {drafts.data?.items.length === 0 ? (
          <Text className="text-base text-text-muted dark:text-text-muted-dark">
            {t('sell.entry.drafts_empty')}
          </Text>
        ) : null}
        {drafts.data?.items.map((draft) => {
          const title = draft.title ?? t('myListings.card.untitled');
          const edited = t('sell.entry.draft_edited', {
            date: formatDate(draft.updatedAt, language),
          });
          return (
            <Pressable
              key={draft.id}
              accessibilityRole="button"
              accessibilityLabel={`${title}, ${edited}`}
              accessibilityHint={t('myListings.action.continue')}
              onPress={() => {
                onOpenDraft(draft.id);
              }}
              className="min-h-12 gap-1 rounded-lg border border-border-strong bg-surface px-4 py-3 active:opacity-80 dark:border-border-strong-dark dark:bg-surface-dark"
            >
              <Text className="text-base font-medium text-text dark:text-text-dark">{title}</Text>
              <Text className="text-sm text-text-muted dark:text-text-muted-dark">{edited}</Text>
            </Pressable>
          );
        })}
      </View>

      <Button label={t('sell.entry.my_listings')} variant="secondary" onPress={onMyListings} />
    </Screen>
  );
}
