import type { Coordinates } from '@bholtav/api-client';
import { type City, findCity } from '@bholtav/validation';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { z } from 'zod';
import type { CurrentLocationResult } from '@/lib/location';
import { useMyProfile } from '@/lib/profile';
import { type KeyValueStore, StorageKey } from '@/lib/secure-storage';

/** Two decimals (~1 km): enough to find items nearby, without keeping the exact position. */
const BROWSE_DECIMALS = 2;

/** A coordinate rounded to ~1 km for browsing (search, home feed, distances). */
export function roundForBrowsing(value: number): number {
  const factor = 10 ** BROWSE_DECIMALS;
  // `+ 0` turns -0 into 0.
  return Math.round(value * factor) / factor + 0;
}

export function roundCoordinatesForBrowsing(point: Coordinates): Coordinates {
  return { lat: roundForBrowsing(point.lat), lng: roundForBrowsing(point.lng) };
}

/**
 * What the buyer picked in the location sheet:
 * - `city`: one of CITIES,
 * - `current`: the device position when it was read (rounded to ~1 km),
 * - `none`: "All of India" (no location, even when the profile has one).
 * No choice at all (`null`) falls back to the profile's default location.
 */
export type LocationChoice =
  { kind: 'city'; slug: string } | { kind: 'current'; coordinates: Coordinates } | { kind: 'none' };

/** The location the buy screens use, and where it comes from. */
export type BuyerLocation =
  | { source: 'city'; coordinates: Coordinates; city: City }
  | { source: 'current'; coordinates: Coordinates }
  | { source: 'profile'; coordinates: Coordinates; locality: string | null };

const coordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const choiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('city'), slug: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('current'), coordinates: coordinatesSchema }),
  z.object({ kind: z.literal('none') }),
]);

/** Reads a stored choice; anything unreadable (or a city no longer listed) counts as none. */
export function parseLocationChoice(raw: string | null): LocationChoice | null {
  if (raw === null) return null;
  try {
    const parsed = choiceSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const choice = parsed.data;
    if (choice.kind === 'city' && findCity(choice.slug) === undefined) return null;
    if (choice.kind === 'current') {
      return { kind: 'current', coordinates: roundCoordinatesForBrowsing(choice.coordinates) };
    }
    return choice;
  } catch {
    return null;
  }
}

export function serializeLocationChoice(choice: LocationChoice): string {
  return JSON.stringify(choice);
}

/** The buyer's choice saved on this device (null when none or unreadable). */
export async function loadLocationChoice(storage: KeyValueStore): Promise<LocationChoice | null> {
  return parseLocationChoice(await storage.get(StorageKey.BuyerLocation));
}

/**
 * The location to browse from, in this order: the chosen city or current position (whichever the
 * buyer picked last), else the profile's default location, else none.
 */
export function resolveBuyerLocation(
  choice: LocationChoice | null,
  profile: { location: Coordinates | null; locality: string | null } | null,
): BuyerLocation | null {
  if (choice?.kind === 'city') {
    const city = findCity(choice.slug);
    if (city !== undefined) {
      return { source: 'city', city, coordinates: { lat: city.lat, lng: city.lng } };
    }
  }
  if (choice?.kind === 'current') {
    return { source: 'current', coordinates: roundCoordinatesForBrowsing(choice.coordinates) };
  }
  if (choice?.kind === 'none') return null;
  if (profile?.location !== null && profile?.location !== undefined) {
    return {
      source: 'profile',
      coordinates: roundCoordinatesForBrowsing(profile.location),
      locality: profile.locality,
    };
  }
  return null;
}

/** Result of "Use my current location". */
export type LocateOutcome = 'ok' | 'denied' | 'unavailable';

interface BuyerLocationState {
  choice: LocationChoice | null;
  choose: (choice: LocationChoice) => void;
  locate: () => Promise<CurrentLocationResult>;
}

const BuyerLocationContext = createContext<BuyerLocationState | null>(null);

/**
 * Keeps the buyer's location choice for the buy screens and remembers it on this device.
 * `locate` reads the device position (expo-location in the app; tests pass their own).
 */
export function BuyerLocationProvider({
  initialChoice,
  storage,
  locate,
  children,
}: {
  initialChoice: LocationChoice | null;
  storage: KeyValueStore;
  locate: () => Promise<CurrentLocationResult>;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState(initialChoice);
  const choose = useCallback(
    (next: LocationChoice) => {
      setChoice(next);
      storage.set(StorageKey.BuyerLocation, serializeLocationChoice(next)).catch(() => {
        // Not remembered: the buyer chooses again next time, which is harmless.
      });
    },
    [storage],
  );
  const value = useMemo(() => ({ choice, choose, locate }), [choice, choose, locate]);
  return <BuyerLocationContext value={value}>{children}</BuyerLocationContext>;
}

export interface BuyerLocationApi {
  /** The location to browse from; null = all of India. */
  location: BuyerLocation | null;
  choice: LocationChoice | null;
  chooseCity: (slug: string) => void;
  chooseAllIndia: () => void;
  /** Asks for permission and uses the current position (rounded to ~1 km). */
  locateMe: () => Promise<LocateOutcome>;
}

/** The buyer's location (needs <BuyerLocationProvider> and a signed-in user for the profile). */
export function useBuyerLocation(): BuyerLocationApi {
  const state = useContext(BuyerLocationContext);
  if (state === null) {
    throw new Error('useBuyerLocation must be used inside <BuyerLocationProvider>');
  }
  const profile = useMyProfile();
  const { choice, choose, locate } = state;
  const profileData = profile.data;

  const location = useMemo(
    () =>
      resolveBuyerLocation(
        choice,
        profileData === undefined || profileData === null
          ? null
          : { location: profileData.defaultLocation, locality: profileData.defaultLocality },
      ),
    [choice, profileData],
  );

  const chooseCity = useCallback(
    (slug: string) => {
      choose({ kind: 'city', slug });
    },
    [choose],
  );
  const chooseAllIndia = useCallback(() => {
    choose({ kind: 'none' });
  }, [choose]);
  const locateMe = useCallback(async (): Promise<LocateOutcome> => {
    const result = await locate();
    if (result.status !== 'ok') return result.status;
    choose({ kind: 'current', coordinates: roundCoordinatesForBrowsing(result.coordinates) });
    return 'ok';
  }, [choose, locate]);

  return { location, choice, chooseCity, chooseAllIndia, locateMe };
}
