import { listingPath, type ListingCard } from '@bholtav/validation';

/*
 * GeoJSON for the maps. Listings are placed at their APPROXIMATE location (the ~1 km grid point the
 * API returns); the exact point is never known to the website.
 */

export type Position = [number, number];

/** A type alias (not an interface) so it fits GeoJSON's open `properties` object. */
export type ListingPinProperties = {
  id: string;
  title: string;
  /** Formatted price (`₹35,000`). */
  price: string;
  href: string;
  /** Cover photo URL ('' when none: GeoJSON properties are kept flat and non-null). */
  image: string;
};

export interface PointFeature<P> {
  type: 'Feature';
  id?: string | number;
  geometry: { type: 'Point'; coordinates: Position };
  properties: P;
}

export interface FeatureCollection<F> {
  type: 'FeatureCollection';
  features: F[];
}

export interface PolygonFeature {
  type: 'Feature';
  geometry: { type: 'Polygon'; coordinates: Position[][] };
  properties: Record<string, never>;
}

/** One pin per listing (MapLibre clusters them). */
export function listingsGeoJson(
  items: readonly ListingCard[],
  price: (paise: number) => string,
): FeatureCollection<PointFeature<ListingPinProperties>> {
  return {
    type: 'FeatureCollection',
    features: items.map((item) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [item.approxLocation.lng, item.approxLocation.lat],
      },
      properties: {
        id: item.id,
        title: item.title,
        price: price(item.pricePaise),
        href: listingPath(item),
        image: item.coverPhoto?.url ?? '',
      },
    })),
  };
}

const EARTH_RADIUS_KM = 6371.0088;

/** A circle of `radiusKm` around `center` as a polygon with `steps` corners (closed ring). */
export function circlePolygon(
  center: { lat: number; lng: number },
  radiusKm: number,
  steps = 64,
): PolygonFeature {
  const angular = radiusKm / EARTH_RADIUS_KM;
  const lat1 = (center.lat * Math.PI) / 180;
  const lng1 = (center.lng * Math.PI) / 180;
  const ring: Position[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const bearing = ((step % steps) / steps) * 2 * Math.PI;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
    );
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      );
    ring.push([(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
}

/** [[west, south], [east, north]] around the pins, or null without pins. */
export function boundsOf(
  items: readonly { approxLocation: { lat: number; lng: number } }[],
): [Position, Position] | null {
  if (items.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const { approxLocation } of items) {
    west = Math.min(west, approxLocation.lng);
    east = Math.max(east, approxLocation.lng);
    south = Math.min(south, approxLocation.lat);
    north = Math.max(north, approxLocation.lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}
