import { findCity, nearestCity, type City } from '@bholtav/validation';

/*
 * The buyer's location for browsing (home feed "near you", distances, "nearest" sort). Kept in a
 * cookie so server-rendered pages use it too. Only a rounded position is stored (2 decimals,
 * about 1 km): it is not secret, so the cookie is readable by the page (not httpOnly).
 * No cookie = no location ("All of India").
 */

export const LOCATION_COOKIE = 'bholtav_loc';
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
/** `<lat>|<lng>[|<city slug>]`: `|` needs no escaping in a cookie value. */
const SEPARATOR = '|';

export interface BuyerLocation {
  readonly lat: number;
  readonly lng: number;
  /** The chosen city, or the listed city around a "current location" (null when none). */
  readonly city: string | null;
}

/** Rounds to 2 decimals (~1 km), the only precision the website ever stores. */
export function roundTo2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

const NUMBER = /^-?\d{1,3}(?:\.\d{1,6})?$/;

/** The location in a cookie value, or null when missing or not valid. */
export function parseLocationCookie(value: string | null | undefined): BuyerLocation | null {
  if (value === null || value === undefined || value.length === 0 || value.length > 100) {
    return null;
  }
  const [latText = '', lngText = '', cityText, ...rest] = value.split(SEPARATOR);
  if (rest.length > 0 || !NUMBER.test(latText) || !NUMBER.test(lngText)) return null;
  const lat = Number(latText);
  const lng = Number(lngText);
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const city = cityText === undefined || cityText === '' ? undefined : findCity(cityText);
  return { lat: roundTo2(lat), lng: roundTo2(lng), city: city?.slug ?? null };
}

export function formatLocationCookieValue(location: BuyerLocation): string {
  const parts = [String(roundTo2(location.lat)), String(roundTo2(location.lng))];
  if (location.city !== null) parts.push(location.city);
  return parts.join(SEPARATOR);
}

/** `document.cookie` string that saves (or, for null, deletes) the location. */
export function locationCookie(location: BuyerLocation | null, secure: boolean): string {
  return [
    `${LOCATION_COOKIE}=${location === null ? '' : formatLocationCookieValue(location)}`,
    'Path=/',
    `Max-Age=${location === null ? '0' : String(ONE_YEAR_SECONDS)}`,
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Saves the choice in the browser (the server reads it on the next request). */
export function saveBuyerLocation(location: BuyerLocation | null): void {
  document.cookie = locationCookie(location, window.location.protocol === 'https:');
}

/** A city's centre as the buyer location. */
export function cityLocation(city: City): BuyerLocation {
  return { lat: roundTo2(city.lat), lng: roundTo2(city.lng), city: city.slug };
}

/** A GPS reading as the buyer location (rounded; the listed city around it, if any). */
export function currentLocation(point: { lat: number; lng: number }): BuyerLocation {
  const lat = roundTo2(point.lat);
  const lng = roundTo2(point.lng);
  return { lat, lng, city: nearestCity({ lat, lng })?.slug ?? null };
}
