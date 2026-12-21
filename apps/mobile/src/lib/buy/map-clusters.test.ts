import { describe, expect, it } from '@jest/globals';
import { listingCard } from '@/test-utils/buy-fixtures';
import {
  INDIA_REGION,
  ListingClusters,
  MAX_ZOOM,
  regionForPoints,
  regionForZoom,
  regionToView,
  zoomForRegion,
} from './map-clusters';

const BENGALURU = { lat: 12.97, lng: 77.59 };

describe('map regions', () => {
  it('turns a region into a box and a zoom level', () => {
    const view = regionToView({
      latitude: 12.97,
      longitude: 77.59,
      latitudeDelta: 0.2,
      longitudeDelta: 0.4,
    });
    expect(view.bbox[0]).toBeCloseTo(77.39);
    expect(view.bbox[1]).toBeCloseTo(12.87);
    expect(view.bbox[2]).toBeCloseTo(77.79);
    expect(view.bbox[3]).toBeCloseTo(13.07);
    expect(view.zoom).toBe(10);
  });

  it('keeps the box and zoom inside the map’s range', () => {
    const view = regionToView({
      latitude: 0,
      longitude: 0,
      latitudeDelta: 400,
      longitudeDelta: 720,
    });
    expect(view.bbox).toEqual([-180, -85, 180, 85]);
    expect(view.zoom).toBe(0);
  });

  it('inverts zoom levels', () => {
    for (const zoom of [3, 10, 15]) {
      expect(zoomForRegion(regionForZoom(BENGALURU, zoom))).toBe(zoom);
    }
  });

  it('fits a region around points, or falls back', () => {
    expect(regionForPoints([])).toBe(INDIA_REGION);
    const region = regionForPoints([
      { lat: 12, lng: 77 },
      { lat: 13, lng: 78 },
    ]);
    expect(region.latitude).toBeCloseTo(12.5);
    expect(region.longitude).toBeCloseTo(77.5);
    expect(region.latitudeDelta).toBeGreaterThan(1);
    // One point still gets a visible area.
    expect(regionForPoints([BENGALURU]).latitudeDelta).toBeGreaterThan(0);
  });
});

describe('ListingClusters', () => {
  const near = [1, 2, 3].map((n) =>
    listingCard(n, { approxLocation: { lat: 12.97 + n * 0.001, lng: 77.59 } }),
  );
  const far = listingCard(9, { approxLocation: { lat: 28.61, lng: 77.21 } });

  it('groups close listings when zoomed out and shows each when zoomed in', () => {
    const clusters = new ListingClusters([...near, far]);
    const outView = regionToView(regionForZoom({ lat: 20, lng: 78 }, 4));
    const out = clusters.markers(outView);
    const cluster = out.find((marker) => marker.kind === 'cluster');
    expect(cluster).toMatchObject({ kind: 'cluster', count: 3 });
    expect(out.filter((marker) => marker.kind === 'listing')).toHaveLength(1);
    if (cluster?.kind !== 'cluster') return;
    expect(cluster.expansionZoom).toBeGreaterThan(4);
    expect(cluster.expansionZoom).toBeLessThanOrEqual(MAX_ZOOM + 1);

    const inView = regionToView(regionForZoom({ lat: 12.972, lng: 77.59 }, MAX_ZOOM + 1));
    const zoomedIn = clusters.markers(inView);
    expect(zoomedIn.every((marker) => marker.kind === 'listing')).toBe(true);
    expect(zoomedIn).toHaveLength(3);
  });

  it('only returns markers inside the visible box', () => {
    const clusters = new ListingClusters([...near, far]);
    const delhi = clusters.markers(regionToView(regionForZoom({ lat: 28.61, lng: 77.21 }, 12)));
    expect(delhi).toEqual([
      { kind: 'listing', listing: far, coordinate: { lat: 28.61, lng: 77.21 } },
    ]);
  });
});
