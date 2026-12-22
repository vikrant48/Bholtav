import type { Coordinates, ListingCard } from '@bholtav/api-client';
import Supercluster from 'supercluster';

/** A react-native-maps region. */
export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** What clustering needs: the visible box (`[west, south, east, north]`) and a zoom level. */
export interface MapWindow {
  bbox: [number, number, number, number];
  zoom: number;
}

export const MIN_ZOOM = 0;
/** Points are never shown apart beyond this zoom (they sit on a ~1 km grid anyway). */
export const MAX_ZOOM = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The web-map zoom level whose tiles span `longitudeDelta` degrees across the map. */
export function zoomForRegion(region: MapRegion): number {
  const delta = clamp(region.longitudeDelta, 1e-6, 360);
  return clamp(Math.round(Math.log2(360 / delta)), MIN_ZOOM, 20);
}

/** The visible box and zoom of a region (latitudes clamped to the map's range). */
export function regionToView(region: MapRegion): MapWindow {
  const halfLat = region.latitudeDelta / 2;
  const halfLng = region.longitudeDelta / 2;
  return {
    bbox: [
      clamp(region.longitude - halfLng, -180, 180),
      clamp(region.latitude - halfLat, -85, 85),
      clamp(region.longitude + halfLng, -180, 180),
      clamp(region.latitude + halfLat, -85, 85),
    ],
    zoom: zoomForRegion(region),
  };
}

/** A region centred on `center` at a zoom level (the inverse of zoomForRegion). */
export function regionForZoom(center: Coordinates, zoom: number): MapRegion {
  const delta = 360 / 2 ** clamp(zoom, MIN_ZOOM, 20);
  return {
    latitude: center.lat,
    longitude: center.lng,
    latitudeDelta: delta,
    longitudeDelta: delta,
  };
}

/** India, zoomed out: where the map starts when nothing better is known. */
export const INDIA_REGION: MapRegion = {
  latitude: 20.59,
  longitude: 78.96,
  latitudeDelta: 25,
  longitudeDelta: 25,
};

/** A region showing every point (with a margin), or `fallback` when there are none. */
export function regionForPoints(
  points: readonly Coordinates[],
  fallback: MapRegion = INDIA_REGION,
): MapRegion {
  const first = points[0];
  if (first === undefined) return fallback;
  let south = first.lat;
  let north = first.lat;
  let west = first.lng;
  let east = first.lng;
  for (const point of points) {
    south = Math.min(south, point.lat);
    north = Math.max(north, point.lat);
    west = Math.min(west, point.lng);
    east = Math.max(east, point.lng);
  }
  const minDelta = 0.05;
  return {
    latitude: (south + north) / 2,
    longitude: (west + east) / 2,
    latitudeDelta: Math.max(minDelta, (north - south) * 1.4),
    longitudeDelta: Math.max(minDelta, (east - west) * 1.4),
  };
}

/** One marker on the map: several listings close together, or one listing. */
export type MapMarker =
  | {
      kind: 'cluster';
      id: number;
      count: number;
      coordinate: Coordinates;
      /** The zoom at which the cluster splits up (tap = zoom in there). */
      expansionZoom: number;
    }
  | { kind: 'listing'; listing: ListingCard; coordinate: Coordinates };

interface PointProps {
  index: number;
}

/** Clusters listings by their approximate location (supercluster). */
export class ListingClusters {
  private readonly index: Supercluster<PointProps>;

  constructor(
    private readonly listings: readonly ListingCard[],
    options: { radius?: number } = {},
  ) {
    this.index = new Supercluster<PointProps>({
      radius: options.radius ?? 60,
      maxZoom: MAX_ZOOM,
      minZoom: MIN_ZOOM,
    });
    this.index.load(
      listings.map((listing, index) => ({
        type: 'Feature',
        properties: { index },
        geometry: {
          type: 'Point',
          coordinates: [listing.approxLocation.lng, listing.approxLocation.lat],
        },
      })),
    );
  }

  /** Markers inside the visible part of the map. */
  markers(view: MapWindow): MapMarker[] {
    const markers: MapMarker[] = [];
    for (const feature of this.index.getClusters(view.bbox, view.zoom)) {
      const [lng, lat] = feature.geometry.coordinates;
      if (lng === undefined || lat === undefined) continue;
      const coordinate = { lat, lng };
      const props = feature.properties;
      if ('cluster' in props) {
        markers.push({
          kind: 'cluster',
          id: props.cluster_id,
          count: props.point_count,
          coordinate,
          expansionZoom: Math.min(
            MAX_ZOOM + 1,
            this.index.getClusterExpansionZoom(props.cluster_id),
          ),
        });
      } else {
        // supercluster 9 rebuilds a single point's position from Mercator coordinates, which
        // drifts in the last decimals: pin the marker to the listing's own location instead.
        const listing = this.listings[props.index];
        if (listing !== undefined) {
          markers.push({ kind: 'listing', listing, coordinate: { ...listing.approxLocation } });
        }
      }
    }
    return markers;
  }
}
