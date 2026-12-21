import { describe, expect, it } from 'vitest';
import { CITIES, findCity, formatDistanceKm, greatCircleKm, nearestCity } from './cities.js';

describe('CITIES', () => {
  it('has unique URL-safe slugs and names in English and Hindi', () => {
    const slugs = CITIES.map((city) => city.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const city of CITIES) {
      expect(city.slug).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(city.name.en.length).toBeGreaterThan(0);
      expect(city.name.hi?.length ?? 0).toBeGreaterThan(0);
      expect(city.radiusKm).toBeGreaterThan(0);
      // Inside India's bounding box.
      expect(city.lat).toBeGreaterThan(6);
      expect(city.lat).toBeLessThan(37);
      expect(city.lng).toBeGreaterThan(68);
      expect(city.lng).toBeLessThan(98);
    }
  });

  it('finds a city by slug', () => {
    expect(findCity('mumbai')?.name.en).toBe('Mumbai');
    expect(findCity('atlantis')).toBeUndefined();
  });
});

describe('nearestCity', () => {
  it('returns the closest city whose radius contains the point', () => {
    expect(nearestCity({ lat: 19.1, lng: 72.88 })?.slug).toBe('mumbai');
    expect(nearestCity({ lat: 12.97, lng: 77.6 })?.slug).toBe('bengaluru');
  });

  it('returns undefined far from every city', () => {
    expect(nearestCity({ lat: 23.5, lng: 70.5 })).toBeUndefined();
  });
});

describe('greatCircleKm', () => {
  it('measures Mumbai to Delhi at about 1150 km', () => {
    const km = greatCircleKm({ lat: 19.076, lng: 72.8777 }, { lat: 28.6139, lng: 77.209 });
    expect(km).toBeGreaterThan(1130);
    expect(km).toBeLessThan(1170);
  });

  it('is zero for the same point', () => {
    expect(greatCircleKm({ lat: 10, lng: 70 }, { lat: 10, lng: 70 })).toBe(0);
  });
});

describe('formatDistanceKm', () => {
  it('uses metres below 1 km, rounded to 100 m and at least 100 m', () => {
    expect(formatDistanceKm(0)).toEqual({ value: 100, unit: 'm' });
    expect(formatDistanceKm(0.84)).toEqual({ value: 800, unit: 'm' });
  });

  it('uses one decimal below 10 km and whole km above', () => {
    expect(formatDistanceKm(4.24)).toEqual({ value: 4.2, unit: 'km' });
    expect(formatDistanceKm(35.4)).toEqual({ value: 35, unit: 'km' });
  });
});
