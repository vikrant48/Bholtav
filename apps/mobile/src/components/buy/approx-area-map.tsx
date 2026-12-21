import type { Coordinates } from '@bholtav/api-client';
import { Platform, Text, View } from 'react-native';
import MapView, { Circle } from 'react-native-maps';
import { MapErrorBoundary } from '@/components/sell/location-map';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useThemeColors } from '@/lib/theme';

/** Radius of the area shown (m): the listing's location is only known to ~1 km. */
export const APPROX_RADIUS_M = 1000;
/** About 5 km across: the circle and some of its surroundings. */
const AREA_DELTA = 0.045;

/**
 * A small, still map with a ~1 km circle around the listing's approximate location. There is no
 * pin: the exact place is never known to buyers. Gestures are off so the page scrolls freely
 * (Android draws a static "lite mode" image).
 */
export function ApproxAreaMap({ location }: { location: Coordinates }) {
  const { t } = useI18n();
  const colors = useThemeColors();
  return (
    <MapErrorBoundary
      fallback={
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('search.map.unavailable')}
        </Text>
      }
    >
      <View
        testID="approx-area-map"
        className="h-48 overflow-hidden rounded-lg border border-border dark:border-border-dark"
      >
        <MapView
          style={{ flex: 1 }}
          accessibilityLabel={t('product.map_label')}
          initialRegion={{
            latitude: location.lat,
            longitude: location.lng,
            latitudeDelta: AREA_DELTA,
            longitudeDelta: AREA_DELTA,
          }}
          liteMode={Platform.OS === 'android'}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
        >
          <Circle
            center={{ latitude: location.lat, longitude: location.lng }}
            radius={APPROX_RADIUS_M}
            strokeColor={colors.primary}
            strokeWidth={2}
            fillColor={`${colors.primary}33`}
          />
        </MapView>
      </View>
    </MapErrorBoundary>
  );
}
