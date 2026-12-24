import type * as MapLibre from 'maplibre-gl';

/**
 * Loads MapLibre GL in the browser and points it at the worker the site serves itself
 * (`public/maplibre-gl-worker.mjs`, copied by `scripts/copy-maplibre-worker.mjs`). Without this
 * MapLibre derives the worker's address from its bundled file's URL, which does not exist after
 * bundling, and every map fails with "Worker failed to load".
 */
export const MAPLIBRE_WORKER_PATH = '/maplibre-gl-worker.mjs';

export async function loadMapLibre(): Promise<typeof MapLibre> {
  const maplibre = await import('maplibre-gl');
  if (!maplibre.getWorkerUrl().endsWith(MAPLIBRE_WORKER_PATH)) {
    maplibre.setWorkerUrl(new URL(MAPLIBRE_WORKER_PATH, window.location.origin).href);
  }
  return maplibre;
}
