'use client';

import type { ListingCard } from '@bholtav/validation';
import type { GeoJSONSource, Map as MapLibreMap, MapLayerMouseEvent, Popup } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadMapLibre } from '@/lib/maplibre';
import { useEffect, useMemo, useRef, useState } from 'react';
import { INDIA_VIEW } from '@/components/sell/LocationMap';
import { env } from '@/env';
import { boundsOf, listingsGeoJson, type ListingPinProperties } from '@/lib/browse/map';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { formatPrice } from '@/lib/sell/format';
import styles from './Browse.module.css';

const SOURCE_ID = 'listings';
const CLUSTER_LAYER = 'listing-clusters';
const COUNT_LAYER = 'listing-cluster-count';
const PIN_LAYER = 'listing-pins';
/** Above this zoom pins are no longer grouped (listings sharing a ~1 km point stay together). */
const CLUSTER_MAX_ZOOM = 14;
/** Listings shown in the popup of a group that cannot be split by zooming in. */
const MAX_POPUP_ITEMS = 10;

type MapState = 'loading' | 'ready' | 'failed';

/** A colour from the theme's CSS variables (MapLibre paints need real colour values). */
function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? fallback : value;
}

/** A GeoJSON feature's `properties` as a plain record (MapLibre types them loosely). */
function propertiesOf(feature: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof feature !== 'object' || feature === null || !('properties' in feature)) return null;
  const { properties } = feature;
  return typeof properties === 'object' && properties !== null
    ? (properties as Readonly<Record<string, unknown>>)
    : null;
}

/** The first feature under the pointer (as unknown: checked before use). */
function firstFeature(event: MapLayerMouseEvent): unknown {
  const features: unknown = event.features;
  return Array.isArray(features) ? (features[0] as unknown) : null;
}

function pinOf(feature: unknown): ListingPinProperties | null {
  const properties = propertiesOf(feature);
  if (properties === null) return null;
  const { id, title, price, href, image } = properties;
  if (
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof price !== 'string' ||
    typeof href !== 'string'
  ) {
    return null;
  }
  return { id, title, price, href, image: typeof image === 'string' ? image : '' };
}

/** Popup content built with DOM APIs (titles are user text: never parsed as HTML). */
function pinElement(pin: ListingPinProperties, withImage: boolean): HTMLElement {
  const card = document.createElement('div');
  card.className = styles.popup ?? '';
  if (withImage && pin.image !== '') {
    const image = document.createElement('img');
    image.src = pin.image;
    image.alt = '';
    image.className = styles.popupImage ?? '';
    card.append(image);
  }
  const price = document.createElement('p');
  price.className = styles.popupPrice ?? '';
  price.textContent = pin.price;
  const link = document.createElement('a');
  link.href = pin.href;
  link.className = styles.popupLink ?? '';
  link.textContent = pin.title;
  card.append(price, link);
  return card;
}

function pinListElement(pins: readonly ListingPinProperties[]): HTMLElement {
  const list = document.createElement('ul');
  list.className = styles.popupList ?? '';
  for (const pin of pins) {
    const item = document.createElement('li');
    item.append(pinElement(pin, false));
    list.append(item);
  }
  return list;
}

function pointOf(event: MapLayerMouseEvent): [number, number] | null {
  const feature = firstFeature(event);
  if (typeof feature !== 'object' || feature === null || !('geometry' in feature)) return null;
  const { geometry } = feature;
  if (typeof geometry !== 'object' || geometry === null || !('coordinates' in geometry))
    return null;
  const { coordinates } = geometry;
  if (!Array.isArray(coordinates)) return null;
  const position: readonly unknown[] = coordinates;
  const lng = position[0];
  const lat = position[1];
  return typeof lng === 'number' && typeof lat === 'number' ? [lng, lat] : null;
}

export interface ResultsMapProps {
  /** The results loaded so far (placed at their approximate location). */
  items: readonly ListingCard[];
}

/**
 * Results on a MapLibre map: pins grouped into clusters with counts. Clicking a cluster zooms in
 * (or lists its listings when they share one approximate point); clicking a pin opens a small card
 * linking to the product page. MapLibre is loaded only in the browser, when the map view opens.
 */
export function ResultsMap({ items }: ResultsMapProps) {
  const { t, language } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [state, setState] = useState<MapState>('loading');
  const data = useMemo(
    () => listingsGeoJson(items, (paise) => formatPrice(paise, language)),
    [items, language],
  );
  const dataRef = useRef(data);
  const fittedRef = useRef(false);

  useEffect(() => {
    dataRef.current = data;
  });

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;
    let popup: Popup | null = null;
    loadMapLibre().then(
      (maplibre) => {
        const container = containerRef.current;
        if (cancelled || container === null) return;
        try {
          map = new maplibre.Map({
            container,
            style: env.NEXT_PUBLIC_MAP_STYLE_URL,
            center: [INDIA_VIEW.center.lng, INDIA_VIEW.center.lat],
            zoom: INDIA_VIEW.zoom,
            attributionControl: { compact: true },
          });
        } catch {
          setState('failed');
          return;
        }
        const created = map;
        mapRef.current = created;
        created.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');

        const showPopup = (lngLat: [number, number], content: HTMLElement) => {
          popup?.remove();
          popup = new maplibre.Popup({ closeButton: true, maxWidth: '16rem' })
            .setLngLat(lngLat)
            .setDOMContent(content)
            .addTo(created);
        };

        let loaded = false;
        created.on('load', () => {
          loaded = true;
          // Reuse the style's own label font so cluster counts render with available glyphs.
          const font = created
            .getStyle()
            .layers.map((layer) =>
              layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined,
            )
            .find((value) => Array.isArray(value)) as string[] | undefined;
          created.addSource(SOURCE_ID, {
            type: 'geojson',
            data: dataRef.current,
            cluster: true,
            clusterRadius: 48,
            clusterMaxZoom: CLUSTER_MAX_ZOOM,
          });
          created.addLayer({
            id: CLUSTER_LAYER,
            type: 'circle',
            source: SOURCE_ID,
            filter: ['has', 'point_count'],
            paint: {
              'circle-color': themeColor('--color-primary', '#2563eb'),
              'circle-radius': ['step', ['get', 'point_count'], 16, 10, 20, 50, 26],
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
            },
          });
          created.addLayer({
            id: COUNT_LAYER,
            type: 'symbol',
            source: SOURCE_ID,
            filter: ['has', 'point_count'],
            layout: {
              'text-field': ['get', 'point_count_abbreviated'],
              'text-size': 13,
              ...(font === undefined ? {} : { 'text-font': font }),
            },
            paint: { 'text-color': themeColor('--color-on-primary', '#ffffff') },
          });
          created.addLayer({
            id: PIN_LAYER,
            type: 'circle',
            source: SOURCE_ID,
            filter: ['!', ['has', 'point_count']],
            paint: {
              'circle-color': themeColor('--color-accent-text', '#c2410c'),
              'circle-radius': 9,
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
            },
          });
          setState('ready');
        });
        created.on('error', () => {
          if (!loaded) setState('failed');
        });

        created.on('click', CLUSTER_LAYER, (event) => {
          const point = pointOf(event);
          const clusterId = propertiesOf(firstFeature(event))?.cluster_id;
          const source = created.getSource<GeoJSONSource>(SOURCE_ID);
          if (point === null || typeof clusterId !== 'number' || source === undefined) return;
          void source.getClusterExpansionZoom(clusterId).then(async (zoom) => {
            if (zoom <= CLUSTER_MAX_ZOOM) {
              created.easeTo({ center: point, zoom });
              return;
            }
            // Listings at the same approximate point: list them instead.
            const leaves = await source.getClusterLeaves(clusterId, MAX_POPUP_ITEMS, 0);
            const pins = leaves
              .map((leaf) => pinOf(leaf))
              .filter((pin): pin is ListingPinProperties => pin !== null);
            showPopup(point, pinListElement(pins));
          });
        });
        created.on('click', PIN_LAYER, (event) => {
          const point = pointOf(event);
          const pin = pinOf(firstFeature(event));
          if (point !== null && pin !== null) showPopup(point, pinElement(pin, true));
        });
        for (const layer of [CLUSTER_LAYER, PIN_LAYER]) {
          created.on('mouseenter', layer, () => {
            created.getCanvas().style.cursor = 'pointer';
          });
          created.on('mouseleave', layer, () => {
            created.getCanvas().style.cursor = '';
          });
        }
      },
      () => {
        if (!cancelled) setState('failed');
      },
    );
    return () => {
      cancelled = true;
      mapRef.current = null;
      popup?.remove();
      map?.remove();
    };
  }, []);

  // New results (another page loaded, or a new search): update the pins.
  useEffect(() => {
    const map = mapRef.current;
    if (map === null || state !== 'ready') return;
    void map.getSource<GeoJSONSource>(SOURCE_ID)?.setData(data);
    const bounds = boundsOf(items);
    if (bounds !== null && !fittedRef.current) {
      fittedRef.current = true;
      map.fitBounds(bounds, { padding: 48, maxZoom: 13, duration: 0 });
    }
  }, [data, items, state]);

  return (
    <div className={styles.map}>
      <div
        ref={containerRef}
        role="region"
        aria-label={t('search.map.label')}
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
