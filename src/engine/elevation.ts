import type { GeoFeatureCollection } from './geoConverter.ts';

const EARTH_R = 6371008.8;

function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(a));
}

export function extractAllLineSegments(fc?: GeoFeatureCollection): number[][][] {
  if (!fc?.features) return [];
  const segs: number[][][] = [];
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g?.coordinates) continue;
    if (g.type === 'LineString' && g.coordinates.length >= 2) {
      segs.push(g.coordinates as number[][]);
    } else if (g.type === 'MultiLineString') {
      for (const s of g.coordinates as number[][][]) {
        if (s.length >= 2) segs.push(s);
      }
    }
  }
  return segs;
}

export function computeFeatureCollectionLengthMeters(fc?: GeoFeatureCollection): number {
  const segs = extractAllLineSegments(fc);
  let total = 0;
  for (const seg of segs) {
    for (let i = 1; i < seg.length; i++) {
      total += haversineMeters(seg[i - 1][0], seg[i - 1][1], seg[i][0], seg[i][1]);
    }
  }
  return total;
}

export function formatPipelineDistance(meters: number): string {
  if (meters <= 0) return '';
  if (meters < 1000) return `${meters.toFixed(0)} m`;
  const km = meters / 1000;
  const mi = meters / 1609.344;
  return `${km.toFixed(2)} km (${mi.toFixed(2)} mi)`;
}

/**
 * Sample up to `maxSamples` evenly-spaced points along all line segments with cumulative distance (m).
 */
export function sampleLinePoints(
  fc: GeoFeatureCollection,
  maxSamples = 60
): { lng: number; lat: number; distanceM: number }[] {
  const segs = extractAllLineSegments(fc);
  if (segs.length === 0) return [];

  // Flatten segments with cumulative distance
  const raw: { lng: number; lat: number; distanceM: number }[] = [];
  let cum = 0;
  for (const seg of segs) {
    for (let i = 0; i < seg.length; i++) {
      if (i > 0) {
        cum += haversineMeters(seg[i - 1][0], seg[i - 1][1], seg[i][0], seg[i][1]);
      }
      raw.push({ lng: seg[i][0], lat: seg[i][1], distanceM: cum });
    }
  }

  if (raw.length <= maxSamples) return raw;

  const sampled: { lng: number; lat: number; distanceM: number }[] = [];
  const step = (raw.length - 1) / (maxSamples - 1);
  for (let i = 0; i < maxSamples; i++) {
    sampled.push(raw[Math.round(i * step)]);
  }
  return sampled;
}

export interface ElevationProfilePoint {
  distanceKm: number;
  lat: number;
  lng: number;
  elevationM: number;
}

export interface ElevationProfileResult {
  points: ElevationProfilePoint[];
  stats: {
    totalKm: number;
    totalMi: number;
    minElevM: number;
    maxElevM: number;
    gainM: number;
    lossM: number;
    maxGradePct: number;
  };
}
