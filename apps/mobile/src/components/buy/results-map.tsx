import type { Coordinates, ListingCard } from '@bholtav/api-client';
import { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { Button } from '@/components/button';
import { MapErrorBoundary } from '@/components/sell/location-map';
import { useI18n } from '@/lib/i18n/i18n-context';
import {
  INDIA_REGION,
  ListingClusters,
  type MapMarker,
  type MapRegion,
  regionForPoints,
  regionForZoom,
  regionToView,
} from '@/lib/buy/map-clusters';
import { formatPrice } from '@/lib/sell/format';
import { BuyListingCard } from './listing-card';

/** Zoom of a city-sized area: where the map starts around the buyer when nothing is loaded. */
const CITY_ZOOM = 11;

function toLatLng(point: Coordinates) {
  return { latitude: point.lat, longitude: point.lng };
}

/**
 * The loaded results on a map. Listings close together are clustered (tap a cluster to zoom in);
 * tapping a single pin shows its card. Pins sit on the listings' approximate (~1 km) locations.
 */
export function ResultsMap({
  listings,
  center,
  hasMore,
  loadingMore,
  onLoadMore,
  onOpenListing,
}: {
  listings: readonly ListingCard[];
  /** The buyer's location, for the first view when there are no results. */
  center: Coordinates | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onOpenListing: (listing: ListingCard) => void;
}) {
  const { t, language } = useI18n();
  const map = useRef<MapView>(null);
  const clusters = useMemo(() => new ListingClusters(listings), [listings]);
  const [region, setRegion] = useState<MapRegion>(() =>
    regionForPoints(
      listings.map((listing) => listing.approxLocation),
      center === null ? INDIA_REGION : regionForZoom(center, CITY_ZOOM),
    ),
  );
  const [selected, setSelected] = useState<ListingCard | null>(null);
  const markers = clusters.markers(regionToView(region));

  const onMarker = (marker: MapMarker) => {
    if (marker.kind === 'cluster') {
      setSelected(null);
      map.current?.animateToRegion(regionForZoom(marker.coordinate, marker.expansionZoom), 300);
    } else {
      setSelected(marker.listing);
    }
  };

  const unavailable = (
    <View className="flex-1 items-center justify-center p-6">
      <Text className="text-center text-base text-text-muted dark:text-text-muted-dark">
        {t('search.map.unavailable')}
      </Text>
    </View>
  );

  return (
    <View className="flex-1" testID="results-map">
      <MapErrorBoundary fallback={unavailable}>
        <MapView
          ref={map}
          style={{ flex: 1 }}
          initialRegion={region}
          accessibilityLabel={t('search.map.label')}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          onRegionChangeComplete={(next) => {
            setRegion(next);
          }}
          onPress={(event) => {
            if (event.nativeEvent.action !== 'marker-press') setSelected(null);
          }}
        >
          {markers.map((marker) =>
            marker.kind === 'cluster' ? (
              <Marker
                key={`cluster-${String(marker.id)}`}
                coordinate={toLatLng(marker.coordinate)}
                accessibilityLabel={t('search.map.cluster', { count: marker.count })}
                onPress={() => {
                  onMarker(marker);
                }}
              >
                <View className="h-10 min-w-10 items-center justify-center rounded-full border-2 border-white bg-primary px-2 dark:bg-primary-dark">
                  <Text className="text-sm font-bold text-on-primary dark:text-on-primary-dark">
                    {marker.count}
                  </Text>
                </View>
              </Marker>
            ) : (
              <Marker
                key={marker.listing.id}
                coordinate={toLatLng(marker.coordinate)}
                accessibilityLabel={`${marker.listing.title}, ${formatPrice(marker.listing.pricePaise, language)}`}
                onPress={() => {
                  onMarker(marker);
                }}
              >
                <View className="rounded-full border border-border-strong bg-surface px-2 py-1 dark:border-border-strong-dark dark:bg-surface-dark">
                  <Text className="text-xs font-bold text-text dark:text-text-dark">
                    {formatPrice(marker.listing.pricePaise, language)}
                  </Text>
                </View>
              </Marker>
            ),
          )}
        </MapView>
      </MapErrorBoundary>

      <View
        pointerEvents="box-none"
        className="absolute left-0 right-0 top-0 items-center gap-2 p-3"
      >
        <Text
          accessibilityLiveRegion="polite"
          className="rounded-full bg-surface px-3 py-1 text-sm text-text dark:bg-surface-dark dark:text-text-dark"
        >
          {t('search.map.showing', { count: listings.length })}
        </Text>
        {hasMore ? (
          <Button
            label={t('search.map.load_more')}
            variant="secondary"
            loading={loadingMore}
            onPress={onLoadMore}
          />
        ) : null}
      </View>

      {selected === null ? null : (
        <View className="absolute bottom-0 left-0 right-0 p-3">
          <BuyListingCard listing={selected} layout="list" onPress={onOpenListing} />
        </View>
      )}
    </View>
  );
}
