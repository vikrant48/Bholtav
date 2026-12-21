// @vitest-environment jsdom
import { findCity } from '@bholtav/validation';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cityLocation,
  currentLocation,
  formatLocationCookieValue,
  LOCATION_COOKIE,
  locationCookie,
  parseLocationCookie,
  roundTo2,
  saveBuyerLocation,
} from './location';

afterEach(() => {
  document.cookie = `${LOCATION_COOKIE}=; Path=/; Max-Age=0`;
});

describe('roundTo2', () => {
  it('keeps about 1 km of precision', () => {
    expect(roundTo2(12.971599)).toBe(12.97);
    expect(roundTo2(-0.001)).toBe(0);
    expect(roundTo2(77.596)).toBe(77.6);
  });
});

describe('parseLocationCookie / formatLocationCookieValue', () => {
  it('round-trips a city and a plain position', () => {
    const city = { lat: 12.97, lng: 77.59, city: 'bengaluru' };
    expect(formatLocationCookieValue(city)).toBe('12.97|77.59|bengaluru');
    expect(parseLocationCookie('12.97|77.59|bengaluru')).toEqual(city);
    expect(parseLocationCookie('28.61|77.21')).toEqual({ lat: 28.61, lng: 77.21, city: null });
  });

  it('rounds stored positions and ignores unknown cities', () => {
    expect(parseLocationCookie('12.971599|77.594563|atlantis')).toEqual({
      lat: 12.97,
      lng: 77.59,
      city: null,
    });
  });

  it('refuses anything that is not a valid position', () => {
    for (const value of [
      undefined,
      null,
      '',
      'abc',
      '12.97',
      '91|10',
      '10|181',
      '1e2|3',
      '12.97|77.59|bengaluru|x',
      `${'1'.repeat(200)}|1`,
    ]) {
      expect(parseLocationCookie(value)).toBeNull();
    }
  });
});

describe('locationCookie', () => {
  it('saves for a year (Lax, Secure on https) and deletes with Max-Age=0', () => {
    expect(locationCookie({ lat: 19.08, lng: 72.88, city: 'mumbai' }, true)).toBe(
      'bholtav_loc=19.08|72.88|mumbai; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
    );
    expect(locationCookie(null, false)).toBe('bholtav_loc=; Path=/; Max-Age=0; SameSite=Lax');
  });

  it('is readable back from document.cookie', () => {
    saveBuyerLocation({ lat: 19.08, lng: 72.88, city: 'mumbai' });
    const value = document.cookie
      .split('; ')
      .find((part) => part.startsWith(`${LOCATION_COOKIE}=`))
      ?.slice(LOCATION_COOKIE.length + 1);
    expect(parseLocationCookie(value)).toEqual({ lat: 19.08, lng: 72.88, city: 'mumbai' });
  });
});

describe('cityLocation / currentLocation', () => {
  it('uses the city centre', () => {
    const pune = findCity('pune');
    if (pune === undefined) throw new Error('fixture');
    expect(cityLocation(pune)).toEqual({ lat: 18.52, lng: 73.86, city: 'pune' });
  });

  it('rounds a GPS reading and finds the listed city around it', () => {
    expect(currentLocation({ lat: 12.935123, lng: 77.624987 })).toEqual({
      lat: 12.94,
      lng: 77.62,
      city: 'bengaluru',
    });
    expect(currentLocation({ lat: 0.5, lng: 0.5 }).city).toBeNull();
  });
});
