import { greatCircleKm } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { makeCard } from '@/test-utils/search';
import { boundsOf, circlePolygon, listingsGeoJson } from './map';

describe('listingsGeoJson', () => {
  it('places one pin per listing at its approximate location', () => {
    const a = makeCard({ title: 'Sofa set', approxLocation: { lat: 12.97, lng: 77.59 } });
    const b = makeCard({
      title: 'Cycle',
      coverPhoto: null,
      approxLocation: { lat: 19.08, lng: 72.88 },
    });
    const collection = listingsGeoJson([a, b], (paise) => `₹${String(paise / 100)}`);
    expect(collection.type).toBe('FeatureCollection');
    expect(collection.features).toHaveLength(2);
    expect(collection.features[0]).toEqual({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [77.59, 12.97] },
      properties: {
        id: a.id,
        title: 'Sofa set',
        price: '₹35000',
        href: `/item/sofa-set-${a.id}`,
        image: a.coverPhoto?.url,
      },
    });
    expect(collection.features[1]?.properties.image).toBe('');
  });
});

describe('circlePolygon', () => {
  it('is a closed ring at the given distance from the centre', () => {
    const center = { lat: 12.97, lng: 77.59 };
    const polygon = circlePolygon(center, 1, 32);
    const ring = polygon.geometry.coordinates[0] ?? [];
    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[32]);
    for (const [lng, lat] of ring) {
      expect(greatCircleKm(center, { lat, lng })).toBeCloseTo(1, 2);
    }
  });
});

describe('boundsOf', () => {
  it('spans the pins (null without pins)', () => {
    expect(boundsOf([])).toBeNull();
    expect(
      boundsOf([
        { approxLocation: { lat: 12.97, lng: 77.59 } },
        { approxLocation: { lat: 19.08, lng: 72.88 } },
      ]),
    ).toEqual([
      [72.88, 12.97],
      [77.59, 19.08],
    ]);
  });
});
