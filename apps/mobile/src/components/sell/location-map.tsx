import type { Coordinates } from '@bholtav/api-client';
import { Component, type ReactNode, useEffect, useRef } from 'react';
import { View } from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import { roundCoordinate } from '@/lib/location';

/** India, zoomed out: where the map starts when nothing better is known. */
export const INDIA_CENTRE: Coordinates = { lat: 20.59, lng: 78.96 };
const COUNTRY_DELTA = 20;
/** About a neighbourhood: where the map zooms to once a point is chosen. */
const STREET_DELTA = 0.01;

function regionOf(point: Coordinates, delta: number): Region {
  return {
    latitude: point.lat,
    longitude: point.lng,
    latitudeDelta: delta,
    longitudeDelta: delta,
  };
}

/** Shows `fallback` instead of the map when it fails to render (e.g. no map service). */
export class MapErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * A map with a pin fixed in its centre: the seller moves the map to place the pin. Only map moves
 * made by the seller change the location; a new `location` from outside (GPS) moves the map.
 */
export function LocationMap({
  location,
  startAt,
  onMoved,
  label,
  unavailable,
}: {
  location: Coordinates | null;
  /** Where to start when there is no location yet (e.g. the profile's default location). */
  startAt: Coordinates | null;
  onMoved: (point: Coordinates) => void;
  label: string;
  /** Shown when the map cannot be displayed. */
  unavailable: ReactNode;
}) {
  const map = useRef<MapView>(null);
  const lastPoint = useRef<Coordinates | null>(location);

  useEffect(() => {
    if (location === null) return;
    const last = lastPoint.current;
    if (last !== null && last.lat === location.lat && last.lng === location.lng) return;
    lastPoint.current = location;
    map.current?.animateToRegion(regionOf(location, STREET_DELTA), 400);
  }, [location]);

  const initialRegion =
    location !== null
      ? regionOf(location, STREET_DELTA)
      : startAt !== null
        ? regionOf(startAt, STREET_DELTA * 10)
        : regionOf(INDIA_CENTRE, COUNTRY_DELTA);

  return (
    <MapErrorBoundary fallback={unavailable}>
      <View className="h-72 overflow-hidden rounded-lg border border-border dark:border-border-dark">
        <MapView
          ref={map}
          style={{ flex: 1 }}
          initialRegion={initialRegion}
          accessibilityLabel={label}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          onRegionChangeComplete={(region, details) => {
            // Moves made by the app (animateToRegion) are not the seller's choice.
            if (details.isGesture !== true) return;
            const point = {
              lat: roundCoordinate(region.latitude),
              lng: roundCoordinate(region.longitude),
            };
            lastPoint.current = point;
            onMoved(point);
          }}
        />
        {/* The pin: always the centre of the map. */}
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute inset-0 items-center justify-center"
        >
          <View className="mb-6 items-center">
            <View className="h-6 w-6 rounded-full border-2 border-white bg-danger dark:bg-danger-dark" />
            <View className="h-4 w-0.5 bg-danger dark:bg-danger-dark" />
          </View>
        </View>
      </View>
    </MapErrorBoundary>
  );
}
