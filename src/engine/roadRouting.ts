export interface RoadRouteResult {
  distanceKm: number;
  durationHours: number;
  durationLabel: string;
  geometry: [number, number][]; // [lat, lng][]
  source: 'osrm' | 'fallback';
}

const routeCache = new Map<string, RoadRouteResult>();

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDurationHours(hours: number): string {
  const totalMin = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

/**
 * Computes real driving road distance (km), driving time (hours), and highway/road polyline
 * via our backend OSRM road routing proxy (/api/v1/roads/route), falling back gracefully if offline.
 */
export async function fetchRoadRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<RoadRouteResult> {
  const key = `${fromLat.toFixed(4)},${fromLng.toFixed(4)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
  const cached = routeCache.get(key);
  if (cached) return cached;

  try {
    const resp = await fetch(
      `/api/v1/roads/route?fromLat=${fromLat.toFixed(5)}&fromLng=${fromLng.toFixed(5)}&toLat=${toLat.toFixed(5)}&toLng=${toLng.toFixed(5)}`
    );
    if (resp.ok) {
      const data = await resp.json();
      if (Number.isFinite(data?.distanceKm) && Number.isFinite(data?.durationHours)) {
        const res: RoadRouteResult = {
          distanceKm: Number(data.distanceKm),
          durationHours: Number(data.durationHours),
          durationLabel: formatDurationHours(Number(data.durationHours)),
          geometry: Array.isArray(data.geometry) ? data.geometry : [[fromLat, fromLng], [toLat, toLng]],
          source: data.source === 'osrm' ? 'osrm' : 'fallback',
        };
        routeCache.set(key, res);
        return res;
      }
    }
  } catch {
    // offline fallback below
  }

  // Offline fallback estimate (1.28x road factor @ 80 km/h avg)
  const km = Math.round(haversineKm(fromLat, fromLng, toLat, toLng) * 1.28 * 100) / 100;
  const hrs = Math.round((km / 80) * 100) / 100;
  const fallback: RoadRouteResult = {
    distanceKm: km,
    durationHours: hrs,
    durationLabel: formatDurationHours(hrs),
    geometry: [
      [fromLat, fromLng],
      [toLat, toLng],
    ],
    source: 'fallback',
  };
  return fallback;
}
