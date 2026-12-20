import type { Coordinates } from '@bholtav/api-client';

/** ~1 m precision: enough for "near me", and no more precise than needed. */
const DECIMALS = 5;

export function roundCoordinate(value: number): number {
  const factor = 10 ** DECIMALS;
  return Math.round(value * factor) / factor;
}

export type LocateResult =
  { status: 'ok'; location: Coordinates } | { status: 'denied' } | { status: 'unavailable' };

/** One GPS / Wi-Fi reading, rounded. The browser asks the user for permission. */
export function locate(geolocation: Geolocation | undefined): Promise<LocateResult> {
  if (geolocation === undefined) return Promise.resolve({ status: 'unavailable' });
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (position) => {
        resolve({
          status: 'ok',
          location: {
            lat: roundCoordinate(position.coords.latitude),
            lng: roundCoordinate(position.coords.longitude),
          },
        });
      },
      (error) => {
        resolve({ status: error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable' });
      },
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 },
    );
  });
}
