'use client';

import type { Coordinates } from '@bholtav/api-client';
import type { LngLat, Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMapLibre } from '@/lib/maplibre';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { env } from '@/env';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { roundCoordinate } from '@/lib/profile/location';
import styles from './Sell.module.css';

/** India's centre, for a map with no location yet. */
export const INDIA_VIEW = { center: { lat: 20.59, lng: 78.96 }, zoom: 4 } as const;
/** Zoom for a known location (street level). */
export const PLACE_ZOOM = 15;

export interface LocationMapProps {
  /** The pin (null: no pin yet). */
  value: Coordinates | null;
  /** Where the map starts when there is no pin. */
  fallback: { center: Coordinates; zoom: number };
  onChange: (value: Coordinates) => void;
  readOnly: boolean;
}

interface MapParts {
  map: MapLibreMap;
  createMarker: () => Marker;
  marker: Marker | null;
}

type MapState = 'loading' | 'ready' | 'failed';

function toCoordinates(lngLat: LngLat): Coordinates {
  const wrapped = lngLat.wrap();
  return { lat: roundCoordinate(wrapped.lat), lng: roundCoordinate(wrapped.lng) };
}

/**
 * MapLibre map with a draggable pin (click the map to move it there; keyboard users pan the map
 * with the arrow keys and press "Put the pin in the centre"). MapLibre is loaded only in the
 * browser, when the location step opens. The coordinates are never shown as text.
 */
export function LocationMap({ value, fallback, onChange, readOnly }: LocationMapProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const partsRef = useRef<MapParts | null>(null);
  const onChangeRef = useRef(onChange);
  const readOnlyRef = useRef(readOnly);
  /** The last position the map itself reported (no need to move the view to it). */
  const placedRef = useRef<Coordinates | null>(null);
  const [state, setState] = useState<MapState>('loading');
  // The view the map opens with (later changes of `value` move the pin instead).
  const [initial] = useState(() =>
    value === null
      ? { center: fallback.center, zoom: fallback.zoom, pin: null }
      : { center: value, zoom: PLACE_ZOOM, pin: value },
  );

  useEffect(() => {
    onChangeRef.current = onChange;
    readOnlyRef.current = readOnly;
  });

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;
    loadMapLibre().then(
      (maplibre) => {
        const container = containerRef.current;
        if (cancelled || container === null) return;
        try {
          map = new maplibre.Map({
            container,
            style: env.NEXT_PUBLIC_MAP_STYLE_URL,
            center: [initial.center.lng, initial.center.lat],
            zoom: initial.zoom,
            attributionControl: { compact: true },
          });
        } catch {
          // No WebGL, or the style URL is not usable.
          setState('failed');
          return;
        }
        const created = map;
        created.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        const parts: MapParts = {
          map: created,
          marker: null,
          createMarker: () => {
            const marker = new maplibre.Marker({ draggable: !readOnlyRef.current });
            marker.getElement().setAttribute('aria-hidden', 'true');
            marker.on('dragend', () => {
              const next = toCoordinates(marker.getLngLat());
              placedRef.current = next;
              onChangeRef.current(next);
            });
            return marker;
          },
        };
        partsRef.current = parts;
        if (initial.pin !== null) {
          parts.marker = parts
            .createMarker()
            .setLngLat([initial.pin.lng, initial.pin.lat])
            .addTo(created);
        }
        let loaded = false;
        created.on('load', () => {
          loaded = true;
          setState('ready');
        });
        created.on('error', () => {
          // Errors after loading are single tiles; before loading the style itself failed.
          if (!loaded) setState('failed');
        });
        created.on('click', (event) => {
          if (readOnlyRef.current) return;
          const next = toCoordinates(event.lngLat);
          placedRef.current = next;
          onChangeRef.current(next);
        });
      },
      () => {
        if (!cancelled) setState('failed');
      },
    );
    return () => {
      cancelled = true;
      partsRef.current = null;
      map?.remove();
    };
  }, [initial]);

  // Show the pin where `value` is (dragged, clicked, GPS or typed elsewhere).
  useEffect(() => {
    const parts = partsRef.current;
    if (parts === null) return;
    if (value === null) {
      parts.marker?.remove();
      parts.marker = null;
      return;
    }
    if (parts.marker === null) parts.marker = parts.createMarker().addTo(parts.map);
    parts.marker.setLngLat([value.lng, value.lat]);
    const placed = placedRef.current;
    if (placed === null || placed.lat !== value.lat || placed.lng !== value.lng) {
      // A position from outside the map (e.g. GPS): bring it into view.
      parts.map.easeTo({
        center: [value.lng, value.lat],
        zoom: Math.max(parts.map.getZoom(), PLACE_ZOOM),
      });
    }
  }, [value, state]);

  const pinAtCentre = () => {
    const parts = partsRef.current;
    if (parts === null) return;
    const next = toCoordinates(parts.map.getCenter());
    placedRef.current = next;
    onChange(next);
  };

  return (
    <div className={styles.stack}>
      <div className={styles.map}>
        <div
          ref={containerRef}
          role="region"
          aria-label={t('sell.location.map_label')}
          style={{ position: 'absolute', inset: 0 }}
        />
        {state === 'ready' ? null : (
          <p className={styles.mapStatus} role="status">
            {state === 'loading' ? t('common.loading') : t('sell.location.map_unavailable')}
          </p>
        )}
      </div>
      {readOnly || state !== 'ready' ? null : (
        <>
          <p className={styles.small}>{t('sell.location.pin_hint_web')}</p>
          <Button variant="secondary" onClick={pinAtCentre}>
            {t('sell.location.pin_center')}
          </Button>
        </>
      )}
    </div>
  );
}
