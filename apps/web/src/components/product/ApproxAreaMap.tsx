'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMapLibre } from '@/lib/maplibre';
import { useEffect, useRef, useState } from 'react';
import styles from '@/components/browse/Browse.module.css';
import { env } from '@/env';
import { circlePolygon } from '@/lib/browse/map';
import { useI18n } from '@/lib/i18n/I18nProvider';

/** Radius of the shaded area: the approximate location is on a ~1 km grid. */
export const APPROX_RADIUS_KM = 1;
const AREA_ZOOM = 13;

type MapState = 'loading' | 'ready' | 'failed';

function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? fallback : value;
}

/**
 * The item's approximate area: a shaded circle of about 1 km around the rounded location the API
 * gives. There is deliberately no pin: buyers never see an exact point.
 */
export function ApproxAreaMap({ center }: { center: { lat: number; lng: number } }) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<MapState>('loading');
  const [initial] = useState(center);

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
            center: [initial.lng, initial.lat],
            zoom: AREA_ZOOM,
            maxZoom: 15,
            attributionControl: { compact: true },
            cooperativeGestures: true,
          });
        } catch {
          setState('failed');
          return;
        }
        const created = map;
        created.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        let loaded = false;
        created.on('load', () => {
          loaded = true;
          const color = themeColor('--color-primary', '#2563eb');
          created.addSource('approx-area', {
            type: 'geojson',
            data: circlePolygon(initial, APPROX_RADIUS_KM),
          });
          created.addLayer({
            id: 'approx-area-fill',
            type: 'fill',
            source: 'approx-area',
            paint: { 'fill-color': color, 'fill-opacity': 0.18 },
          });
          created.addLayer({
            id: 'approx-area-outline',
            type: 'line',
            source: 'approx-area',
            paint: { 'line-color': color, 'line-width': 2 },
          });
          setState('ready');
        });
        created.on('error', () => {
          if (!loaded) setState('failed');
        });
      },
      () => {
        if (!cancelled) setState('failed');
      },
    );
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [initial]);

  return (
    <div className={[styles.map, styles.mapSmall].join(' ')}>
      <div
        ref={containerRef}
        role="region"
        aria-label={t('product.map_label')}
        style={{ position: 'absolute', inset: 0 }}
      />
      {state === 'ready' ? null : (
        <p className={styles.mapStatus} role="status">
          {state === 'loading' ? t('common.loading') : t('sell.location.map_unavailable')}
        </p>
      )}
    </div>
  );
}
