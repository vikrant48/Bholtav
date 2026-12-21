import { describe, expect, it, jest } from '@jest/globals';
import type { MyProfile } from '@bholtav/api-client';
import { findCity } from '@bholtav/validation';
import { fireEvent, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import type { CurrentLocationResult } from '@/lib/location';
import { StorageKey } from '@/lib/secure-storage';
import { fakeApi, memoryStorage, testSession } from '@/test-utils/fake-api';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import {
  loadLocationChoice,
  parseLocationChoice,
  resolveBuyerLocation,
  roundForBrowsing,
  serializeLocationChoice,
  useBuyerLocation,
} from './buyer-location';

describe('location rounding', () => {
  it('rounds to two decimals (~1 km)', () => {
    expect(roundForBrowsing(12.93524)).toBe(12.94);
    expect(roundForBrowsing(77.62448)).toBe(77.62);
    expect(Object.is(roundForBrowsing(-0.001), 0)).toBe(true);
  });
});

describe('stored choice', () => {
  it('round-trips and rounds a stored position', () => {
    expect(parseLocationChoice(serializeLocationChoice({ kind: 'city', slug: 'pune' }))).toEqual({
      kind: 'city',
      slug: 'pune',
    });
    expect(
      parseLocationChoice(
        JSON.stringify({ kind: 'current', coordinates: { lat: 12.93524, lng: 77.62448 } }),
      ),
    ).toEqual({ kind: 'current', coordinates: { lat: 12.94, lng: 77.62 } });
    expect(parseLocationChoice(serializeLocationChoice({ kind: 'none' }))).toEqual({
      kind: 'none',
    });
  });

  it('ignores unreadable values and unknown cities', () => {
    expect(parseLocationChoice(null)).toBeNull();
    expect(parseLocationChoice('not json')).toBeNull();
    expect(parseLocationChoice('{"kind":"city","slug":"atlantis"}')).toBeNull();
    expect(parseLocationChoice('{"kind":"current","coordinates":{"lat":200,"lng":0}}')).toBeNull();
  });
});

describe('resolveBuyerLocation', () => {
  const profile = { location: { lat: 18.52043, lng: 73.85674 }, locality: 'Kothrud, Pune' };

  it('uses the chosen city or position first', () => {
    const delhi = findCity('delhi');
    expect(resolveBuyerLocation({ kind: 'city', slug: 'delhi' }, profile)).toEqual({
      source: 'city',
      city: delhi,
      coordinates: { lat: delhi?.lat, lng: delhi?.lng },
    });
    expect(
      resolveBuyerLocation({ kind: 'current', coordinates: { lat: 12.97, lng: 77.59 } }, profile),
    ).toEqual({ source: 'current', coordinates: { lat: 12.97, lng: 77.59 } });
  });

  it('falls back to the profile location (rounded), then to none', () => {
    expect(resolveBuyerLocation(null, profile)).toEqual({
      source: 'profile',
      coordinates: { lat: 18.52, lng: 73.86 },
      locality: 'Kothrud, Pune',
    });
    expect(resolveBuyerLocation(null, { location: null, locality: null })).toBeNull();
    expect(resolveBuyerLocation(null, null)).toBeNull();
  });

  it('"All of India" wins over the profile location', () => {
    expect(resolveBuyerLocation({ kind: 'none' }, profile)).toBeNull();
  });
});

const PROFILE: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function Probe() {
  const { location, locateMe, chooseCity } = useBuyerLocation();
  return (
    <>
      <Text testID="location">{JSON.stringify(location?.coordinates ?? null)}</Text>
      <Pressable accessibilityRole="button" onPress={() => void locateMe()}>
        <Text>locate</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          chooseCity('pune');
        }}
      >
        <Text>pune</Text>
      </Pressable>
    </>
  );
}

describe('useBuyerLocation', () => {
  it('uses the current position rounded to ~1 km and remembers the choice', async () => {
    const api = fakeApi({ 'GET /v1/me/profile': () => Response.json(PROFILE) });
    const { storage, values } = memoryStorage();
    const services = createTestServices({ fetch: api.fetch, storage });
    await services.manager.setSession(testSession());
    const locate = jest.fn<() => Promise<CurrentLocationResult>>(() =>
      Promise.resolve({ status: 'ok', coordinates: { lat: 12.93524, lng: 77.62448 } }),
    );

    await renderApp(<Probe />, { services, locate });
    expect(screen.getByTestId('location')).toHaveTextContent('null');

    await fireEvent.press(screen.getByRole('button', { name: 'locate' }));
    expect(screen.getByTestId('location')).toHaveTextContent('{"lat":12.94,"lng":77.62}');
    expect(await loadLocationChoice(storage)).toEqual({
      kind: 'current',
      coordinates: { lat: 12.94, lng: 77.62 },
    });

    await fireEvent.press(screen.getByRole('button', { name: 'pune' }));
    expect(values.get(StorageKey.BuyerLocation)).toBe('{"kind":"city","slug":"pune"}');
  });
});
