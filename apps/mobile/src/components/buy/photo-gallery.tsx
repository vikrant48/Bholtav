import type { PublicListing } from '@bholtav/api-client';
import { useState } from 'react';
import { FlatList, Image, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '@/lib/i18n/i18n-context';

type Photo = PublicListing['photos'][number];

/** The smallest variant that is sharp at `width` points on this screen (medium, else large). */
export function photoVariantFor(photo: Photo, width: number, scale: number) {
  return width * scale <= photo.variants.medium.width
    ? photo.variants.medium
    : photo.variants.large;
}

/** Swipeable photos (one per page) with "Photo 2 of 5". */
export function PhotoGallery({ photos, title }: { photos: readonly Photo[]; title: string }) {
  const { t } = useI18n();
  const { width, scale } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const height = Math.round((width * 3) / 4);

  if (photos.length === 0) {
    return <View style={{ width, height }} className="bg-border dark:bg-border-dark" />;
  }

  return (
    <View accessibilityLabel={t('product.gallery')}>
      <FlatList
        horizontal
        pagingEnabled
        data={photos}
        keyExtractor={(photo) => photo.id}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_data, itemIndex) => ({
          length: width,
          offset: width * itemIndex,
          index: itemIndex,
        })}
        onMomentumScrollEnd={(event) => {
          setIndex(Math.round(event.nativeEvent.contentOffset.x / width));
        }}
        renderItem={({ item, index: itemIndex }) => (
          <Image
            source={{ uri: photoVariantFor(item, width, scale).url }}
            accessibilityLabel={`${title}, ${t('product.photo_of', {
              index: itemIndex + 1,
              total: photos.length,
            })}`}
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            style={{ width, height }}
            className="bg-black"
          />
        )}
      />
      {photos.length > 1 ? (
        <View className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5">
          <Text accessibilityLiveRegion="polite" className="text-xs font-medium text-white">
            {t('product.photo_of', { index: index + 1, total: photos.length })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
