import { View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { useI18n } from '@/lib/i18n/i18n-context';

/** After publishing: the listing waits for automatic review. */
export function SellPublishedScreen({
  onMyListings,
  onSellAnother,
}: {
  onMyListings: () => void;
  onSellAnother: () => void;
}) {
  const { t } = useI18n();
  return (
    <Screen>
      <View className="flex-1 justify-center gap-4">
        <Heading title={t('sell.published.title')} />
        <Notice tone="success" message={t('sell.published.body')} />
        <Button label={t('sell.published.my_listings')} onPress={onMyListings} />
        <Button
          label={t('sell.published.sell_another')}
          variant="secondary"
          onPress={onSellAnother}
        />
      </View>
    </Screen>
  );
}
