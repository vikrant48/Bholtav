// @vitest-environment jsdom
import { sellDraftValuesOf, type SellDraftValues } from '@bholtav/validation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAP_STYLE_URL } from '@/env';
import { I18nProvider } from '@/lib/i18n/I18nProvider';
import { makeListing } from '@/test-utils/listings';
import { INDIA_VIEW, LocationMap, type LocationMapProps } from './LocationMap';
import { LocationStep } from './LocationStep';

interface FakeLngLat {
  lat: number;
  lng: number;
  wrap: () => FakeLngLat;
}

const maps = vi.hoisted(() => ({
  created: [] as {
    options: Record<string, unknown>;
    listeners: Map<string, ((event: unknown) => void)[]>;
    center: { lat: number; lng: number };
    eased: unknown[];
    removed: boolean;
  }[],
  markers: [] as { options: Record<string, unknown>; position: [number, number] | null }[],
  fail: false,
}));

vi.mock('maplibre-gl', () => {
  const lngLat = (lng: number, lat: number): FakeLngLat => {
    const value: FakeLngLat = { lat, lng, wrap: () => value };
    return value;
  };
  class FakeMap {
    private readonly record: (typeof maps.created)[number];
    constructor(options: Record<string, unknown>) {
      if (maps.fail) throw new Error('WebGL is not supported');
      this.record = {
        options,
        listeners: new Map(),
        center: { lat: 12.9716123, lng: 77.5946789 },
        eased: [],
        removed: false,
      };
      maps.created.push(this.record);
    }
    addControl() {
      return this;
    }
    on(event: string, listener: (event: unknown) => void) {
      const list = this.record.listeners.get(event) ?? [];
      list.push(listener);
      this.record.listeners.set(event, list);
      return this;
    }
    getCenter() {
      return lngLat(this.record.center.lng, this.record.center.lat);
    }
    getZoom() {
      return 4;
    }
    easeTo(options: unknown) {
      this.record.eased.push(options);
      return this;
    }
    remove() {
      this.record.removed = true;
    }
  }
  class FakeMarker {
    private readonly record: (typeof maps.markers)[number];
    private readonly element = document.createElement('div');
    constructor(options: Record<string, unknown>) {
      this.record = { options, position: null };
      maps.markers.push(this.record);
    }
    getElement() {
      return this.element;
    }
    on() {
      return this;
    }
    setLngLat(position: [number, number]) {
      this.record.position = position;
      return this;
    }
    getLngLat() {
      const [lng, lat] = this.record.position ?? [0, 0];
      return lngLat(lng, lat);
    }
    addTo() {
      return this;
    }
    remove() {
      this.record.position = null;
    }
  }
  class NavigationControl {
    readonly kind = 'navigation';
  }
  let workerUrl = '';
  return {
    Map: FakeMap,
    Marker: FakeMarker,
    NavigationControl,
    getWorkerUrl: () => workerUrl,
    setWorkerUrl: (url: string) => {
      workerUrl = url;
    },
  };
});

function withI18n(ui: ReactElement) {
  return render(
    <I18nProvider initialLanguage="en" initialSaved={false} onLanguageChange={vi.fn()}>
      {ui}
    </I18nProvider>,
  );
}

function emit(event: string, payload: unknown = {}) {
  const map = maps.created.at(-1);
  if (map === undefined) throw new Error('no map');
  act(() => {
    for (const listener of map.listeners.get(event) ?? []) listener(payload);
  });
}

function mapProps(overrides: Partial<LocationMapProps> = {}): LocationMapProps {
  return { value: null, fallback: INDIA_VIEW, onChange: vi.fn(), readOnly: false, ...overrides };
}

beforeEach(() => {
  maps.created.length = 0;
  maps.markers.length = 0;
  maps.fail = false;
});

afterEach(cleanup);

describe('LocationMap', () => {
  it('opens MapLibre with the configured style at the fallback view', async () => {
    withI18n(<LocationMap {...mapProps()} />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    await waitFor(() => {
      expect(maps.created).toHaveLength(1);
    });
    expect(maps.created[0]?.options).toMatchObject({
      style: DEFAULT_MAP_STYLE_URL,
      center: [INDIA_VIEW.center.lng, INDIA_VIEW.center.lat],
      zoom: INDIA_VIEW.zoom,
    });
    // No pin until the seller sets one.
    expect(maps.markers).toHaveLength(0);
  });

  it('sets the pin by clicking the map or from the centre, rounded', async () => {
    const onChange = vi.fn();
    withI18n(<LocationMap {...mapProps({ onChange })} />);
    await waitFor(() => {
      expect(maps.created).toHaveLength(1);
    });
    emit('load');
    const centre = screen.getByRole('button', { name: 'Put the pin in the centre of the map' });
    expect(screen.getByText(/Drag the pin or click the map/)).toBeTruthy();

    emit('click', {
      lngLat: {
        lat: 19.0760449,
        lng: 72.8776559,
        wrap() {
          return this;
        },
      },
    });
    expect(onChange).toHaveBeenLastCalledWith({ lat: 19.07604, lng: 72.87766 });

    fireEvent.click(centre);
    expect(onChange).toHaveBeenLastCalledWith({ lat: 12.97161, lng: 77.59468 });
  });

  it('shows the pin of a saved location, and moves the view to a new one', async () => {
    const { rerender } = withI18n(
      <LocationMap {...mapProps({ value: { lat: 12.97, lng: 77.59 } })} />,
    );
    await waitFor(() => {
      expect(maps.markers).toHaveLength(1);
    });
    expect(maps.markers[0]?.position).toEqual([77.59, 12.97]);
    expect(maps.markers[0]?.options).toEqual({ draggable: true });

    rerender(
      <I18nProvider initialLanguage="en" initialSaved={false} onLanguageChange={vi.fn()}>
        <LocationMap {...mapProps({ value: { lat: 28.61, lng: 77.2 } })} />
      </I18nProvider>,
    );
    expect(maps.markers[0]?.position).toEqual([77.2, 28.61]);
    expect(maps.created[0]?.eased.at(-1)).toEqual({ center: [77.2, 28.61], zoom: 15 });
  });

  it('is read-only: no centre button, the pin cannot be dragged and clicks are ignored', async () => {
    const onChange = vi.fn();
    withI18n(
      <LocationMap
        {...mapProps({ value: { lat: 12.97, lng: 77.59 }, onChange, readOnly: true })}
      />,
    );
    await waitFor(() => {
      expect(maps.markers).toHaveLength(1);
    });
    emit('load');
    expect(maps.markers[0]?.options).toEqual({ draggable: false });
    expect(screen.queryByRole('button')).toBeNull();
    emit('click', {
      lngLat: {
        lat: 1,
        lng: 2,
        wrap() {
          return this;
        },
      },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says when the map cannot be loaded', async () => {
    maps.fail = true;
    withI18n(<LocationMap {...mapProps()} />);
    expect(await screen.findByText('The map could not be loaded.')).toBeTruthy();
  });

  it('treats a style error before loading as a failed map', async () => {
    withI18n(<LocationMap {...mapProps()} />);
    await waitFor(() => {
      expect(maps.created).toHaveLength(1);
    });
    emit('error');
    expect(screen.getByText('The map could not be loaded.')).toBeTruthy();
  });
});

/** A light stand-in for the map: one button that drops the pin in Pune. */
function FakeLocationMap({ onChange }: LocationMapProps) {
  return (
    <button
      type="button"
      onClick={() => {
        onChange({ lat: 18.52043, lng: 73.85674 });
      }}
    >
      Drop pin
    </button>
  );
}

function geolocationOf(
  answer: { ok: true; lat: number; lng: number } | { ok: false; code: number },
): Geolocation {
  return {
    getCurrentPosition: (success, failure) => {
      if (answer.ok) {
        success({
          coords: { latitude: answer.lat, longitude: answer.lng },
        } as GeolocationPosition);
      } else {
        failure?.({ code: answer.code, PERMISSION_DENIED: 1 } as GeolocationPositionError);
      }
    },
  } as Geolocation;
}

function renderStep(
  values: Partial<SellDraftValues> = {},
  geolocation?: Geolocation,
  readOnly = false,
) {
  const onEdit = vi.fn();
  withI18n(
    <LocationStep
      values={{ ...sellDraftValuesOf(makeListing()), ...values }}
      onEdit={onEdit}
      errors={{}}
      defaultLocation={null}
      readOnly={readOnly}
      geolocation={geolocation}
      mapComponent={FakeLocationMap}
    />,
  );
  return { onEdit };
}

describe('LocationStep', () => {
  it('uses the current location from GPS, rounded', async () => {
    const { onEdit } = renderStep(
      {},
      geolocationOf({ ok: true, lat: 12.971612345, lng: 77.594678912 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    await waitFor(() => {
      expect(onEdit).toHaveBeenCalledWith({ location: { lat: 12.97161, lng: 77.59468 } });
    });
  });

  it('explains when location access is denied', async () => {
    renderStep({}, geolocationOf({ ok: false, code: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Use my current location' }));
    expect(
      await screen.findByText('Location access was denied. Move the map to set the location.'),
    ).toBeTruthy();
  });

  it('takes the pin from the map and the area name from the field', () => {
    const { onEdit } = renderStep();
    fireEvent.click(screen.getByRole('button', { name: 'Drop pin' }));
    expect(onEdit).toHaveBeenCalledWith({ location: { lat: 18.52043, lng: 73.85674 } });
    fireEvent.change(screen.getByLabelText('Area or city'), { target: { value: 'Kothrud, Pune' } });
    expect(onEdit).toHaveBeenLastCalledWith({ locality: 'Kothrud, Pune' });
  });

  it('says the location is set without ever showing the coordinates', () => {
    renderStep({ location: { lat: 18.52043, lng: 73.85674 }, locality: 'Kothrud, Pune' });
    expect(screen.getByText('Location set')).toBeTruthy();
    expect(document.body.textContent).not.toContain('18.52');
    expect(document.body.textContent).not.toContain('73.85');
  });

  it('hides the GPS button when read-only', () => {
    renderStep({}, undefined, true);
    expect(screen.queryByRole('button', { name: 'Use my current location' })).toBeNull();
  });
});
