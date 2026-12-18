import type { MessageLocation } from '../types/matrix';

/**
 * Parses RFC 5870 `geo:lat,lon[,alt][;u=accuracy]` URIs used by Matrix `m.location` & MSC3488.
 */
export function parseGeoUri(uri?: string | null, description?: string): MessageLocation | null {
  if (!uri || typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  const match = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,-?\d+(?:\.\d+)?)?(.*)$/i.exec(trimmed);
  if (!match) return null;

  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const params = match[3] ?? '';
  const uMatch = /;u=(\d+(?:\.\d+)?)/i.exec(params);
  const uncertaintyMeters = uMatch ? Number(uMatch[1]) : undefined;

  return {
    lat,
    lon,
    uncertaintyMeters: Number.isFinite(uncertaintyMeters) ? uncertaintyMeters : undefined,
    geoUri: trimmed,
    description: description?.trim() || undefined,
  };
}

export function formatCoordinates(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${latDir}, ${Math.abs(lon).toFixed(5)}° ${lonDir}`;
}

export function buildOpenStreetMapUrl(lat: number, lon: number, zoom = 16): string {
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=${zoom}/${lat.toFixed(6)}/${lon.toFixed(6)}`;
}

export interface MapTarget {
  lat: number;
  lon: number;
  label?: string;
}

/** Opens Apple's Maps app on an iPhone, iPad or Mac */
export function buildAppleMapsUrl({ lat, lon, label }: MapTarget): string {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `https://maps.apple.com/?ll=${at}&q=${encodeURIComponent(label || at)}`;
}

/** Opens the Google Maps app where it is installed, and its website elsewhere */
export function buildGoogleMapsUrl({ lat, lon }: MapTarget): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
}

/** Android offers every app that can show a place for such an address, with a pin at the place */
export function buildAndroidGeoUrl({ lat, lon, label }: MapTarget): string {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  // The label stands in parentheses, so its own would end it early
  const name = label?.replace(/[()]/g, ' ').trim();
  return `geo:${at}?q=${at}${name ? `(${encodeURIComponent(name)})` : ''}`;
}

export interface TileMosaic {
  zoom: number;
  tiles: { url: string; col: number; row: number }[];
  /** Offset in px from the center tile's top-left where the exact (lat, lon) sits */
  offsetX: number;
  offsetY: number;
}

/**
 * Computes a 3×3 OpenStreetMap Slippy Map tile mosaic centered precisely on (lat, lon).
 * Each tile is 256×256 px; the 3×3 grid is 768×768 px.
 */
export function getOsmTileMosaic(
  lat: number,
  lon: number,
  zoom = 15
): TileMosaic {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const n = 2 ** zoom;
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const centerX = Math.floor(xFloat);
  const centerY = Math.floor(yFloat);
  const offsetX = (xFloat - centerX) * 256;
  const offsetY = (yFloat - centerY) * 256;

  const tiles: { url: string; col: number; row: number }[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = ((centerX + dx) % n + n) % n;
      const ty = Math.max(0, Math.min(n - 1, centerY + dy));
      tiles.push({
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${ty}/${tx}`,
        col: dx + 1,
        row: dy + 1,
      });
    }
  }

  return { zoom, tiles, offsetX, offsetY };
}
