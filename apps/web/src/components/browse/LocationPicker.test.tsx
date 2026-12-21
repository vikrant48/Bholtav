// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi } from '@/test-utils/fake-api';
import { renderWithProviders } from '@/test-utils/render';
import type { BuyerLocation } from '@/lib/browse/location';
import { LocationPicker } from './LocationPicker';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/',
}));

/** A Geolocation that answers once with a position or an error code. */
function fakeGeolocation(answer: { lat: number; lng: number } | { code: number }): Geolocation {
  return {
    getCurrentPosition: (success: PositionCallback, failure?: PositionErrorCallback | null) => {
      if ('code' in answer) {
        failure?.({
          code: answer.code,
          message: 'x',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      } else {
        success({
          coords: { latitude: answer.lat, longitude: answer.lng, accuracy: 10 },
          timestamp: 0,
        } as GeolocationPosition);
      }
    },
    watchPosition: () => 0,
    clearWatch: () => undefined,
  };
}

function renderPicker(
  location: BuyerLocation | null,
  options: { onChange?: (location: BuyerLocation | null) => void; geolocation?: Geolocation } = {},
) {
  const api = fakeApi({
    'POST /v1/auth/refresh': () => apiError(401, 'auth.refresh_invalid'),
  });
  return renderWithProviders(
    <LocationPicker
      location={location}
      onChange={options.onChange}
      geolocation={options.geolocation}
    />,
    { fetch: api.fetch, language: 'en' },
  );
}

function openPicker() {
  fireEvent.click(screen.getByRole('button', { name: /^Your location:/ }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.cookie = 'bholtav_loc=; Path=/; Max-Age=0';
});

describe('LocationPicker', () => {
  it('names the chosen city, the current location or all of India', () => {
    renderPicker({ lat: 19.08, lng: 72.88, city: 'mumbai' });
    expect(
      screen.getByRole('button', { name: 'Your location: Near Mumbai. Change location' }),
    ).toBeTruthy();
    cleanup();
    renderPicker({ lat: 19.5, lng: 75.1, city: null });
    expect(screen.getByRole('button', { name: /Current location/ })).toBeTruthy();
    cleanup();
    renderPicker(null);
    expect(screen.getByRole('button', { name: /All of India/ })).toBeTruthy();
  });

  it('picks a city (rounded centre) and closes', () => {
    const onChange = vi.fn();
    renderPicker(null, { onChange });
    openPicker();
    expect(screen.getByRole('dialog', { name: 'Your location' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mumbai' }));
    expect(onChange).toHaveBeenCalledWith({ lat: 19.08, lng: 72.88, city: 'mumbai' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('uses the current position, rounded to about 1 km', async () => {
    const onChange = vi.fn();
    renderPicker(null, {
      onChange,
      geolocation: fakeGeolocation({ lat: 12.971_634, lng: 77.594_612 }),
    });
    openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ lat: 12.97, lng: 77.59, city: 'bengaluru' });
    });
  });

  it('explains when location access is off', async () => {
    const onChange = vi.fn();
    renderPicker(null, { onChange, geolocation: fakeGeolocation({ code: 1 }) });
    openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    expect(await screen.findByText('Location access is off. Choose a city instead.')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('by default saves the choice in the cookie and renders the page again', () => {
    renderPicker({ lat: 19.08, lng: 72.88, city: 'mumbai' });
    openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'Delhi' }));
    expect(document.cookie).toContain('bholtav_loc=28.61|77.21|delhi');
    expect(router.refresh).toHaveBeenCalledTimes(1);

    openPicker();
    fireEvent.click(screen.getByRole('button', { name: 'All of India' }));
    expect(document.cookie).not.toContain('bholtav_loc=28.61');
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });
});
