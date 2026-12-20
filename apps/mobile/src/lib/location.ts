import type { Coordinates } from '@bholtav/api-client';
import * as Location from 'expo-location';

/** About 1 m at the equator; more precision adds nothing and only reveals more. */
const DECIMALS = 5;

export function roundCoordinate(value: number): number {
  const factor = 10 ** DECIMALS;
  return Math.round(value * factor) / factor;
}

export type CurrentLocationResult =
  { status: 'ok'; coordinates: Coordinates } | { status: 'denied' } | { status: 'unavailable' };

/**
 * Asks for foreground location permission and reads the current position (rounded to ~1 m).
 * The exact point is private: the app never displays it, and other users will only ever see an
 * approximate area.
 */
export async function getCurrentLocation(): Promise<CurrentLocationResult> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { status: 'denied' };
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      status: 'ok',
      coordinates: {
        lat: roundCoordinate(position.coords.latitude),
        lng: roundCoordinate(position.coords.longitude),
      },
    };
  } catch {
    return { status: 'unavailable' };
  }
}
